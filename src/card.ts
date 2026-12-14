// Gives a card's text, from what the person wrote: the text itself, or a link
// to the issue that holds it.

import { HiveError } from "./error.ts";
import { TRACKERS } from "./trackers/index.ts";
import type { Issue, IssueName } from "./trackers/tracker.ts";

/**
 * The card that `text` is, or that it leads to when it is a link and nothing
 * else. Its first line names it. An issue that was broken down into others, or
 * that is blocked, isn't a card to start, and the error says what to do.
 */
export async function readCard(text: string): Promise<string> {
  const link = text.trim();
  if (!/^https?:\/\/\S+$/i.test(link)) return text;

  for (const tracker of URL.canParse(link) ? TRACKERS : []) {
    const issue = await tracker.read(new URL(link));
    if (issue === null) continue;
    if (issue.subIssues.length > 0) throw new HiveError(brokenDown(issue));
    const blocked = whyBlocked(issue);
    if (blocked !== null) throw new HiveError(blocked);
    return cardOf(issue);
  }
  const examples = TRACKERS.map(({ example }) => `  ${example}`).join("\n");
  throw new HiveError(`hive can't read a card from ${link}. It can from a link to an issue, such as:\n${examples}\nFor anything else, paste the card's text in place of the link.`);
}

function cardOf({ name, title, link, description, parent }: Issue): string {
  const card = `${name} ${title}\n\nLink: ${link}\n\n${description}`.trim();
  if (parent === null) return card;
  const about = `This card is one part of ${linked(parent)}. Do only what the card asks. The other parts are cards of their own.`;
  const context = parent.description.trim() === "" ? "" : ` Below is what ${parent.name} says, to show what the card is for.\n\n${parent.description}`;
  return `${card}\n\n## The issue this card is a part of\n\n${about}${context}`.trim();
}

/** How the sub-issues of an issue stand. They are what gets built, so the issue itself is only the record of the whole. */
function brokenDown({ blockers, subIssues, ...issue }: Issue): string {
  // Whatever blocks the issue blocks every part of it.
  const open = subIssues.filter(({ closed }) => !closed).map((sub) => ({ ...sub, blockers: joined(sub.blockers, blockers) }));
  const [free, blocked] = [open.filter((sub) => sub.blockers.length === 0), open.filter((sub) => sub.blockers.length > 0)];
  const left = open.length === 0 ? ", so there is nothing left to start" : "";
  const closed = `Closed so far: ${subIssues.length - open.length} of ${subIssues.length}${left}.`;
  const parts = [`${title(issue)} is broken down into sub-issues, so hive runs those as cards, and never the issue itself. ${closed}`];
  if (free.length > 0) parts.push(`Nothing blocks:\n${free.map((sub) => `- ${linked(sub)}`).join("\n")}`);
  if (blocked.length > 0) parts.push(`Blocked:\n${blocked.map((sub) => `- ${linked(sub)}\n  It waits for ${sub.blockers.map(title).join(" and ")}.`).join("\n")}`);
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

function linked(issue: IssueName): string {
  return `${title(issue)}, ${issue.link}`;
}
