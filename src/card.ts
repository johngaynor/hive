// Gives a card's text, from what the person wrote: the text itself, or a link
// to the issue that holds it.

import { HiveError } from "./error.ts";
import { TRACKERS } from "./trackers/index.ts";

/** The card that `text` is, or that it leads to when it is a link and nothing else. Its first line names it. */
export async function readCard(text: string): Promise<string> {
  const link = text.trim();
  if (!/^https?:\/\/\S+$/i.test(link)) return text;

  for (const tracker of URL.canParse(link) ? TRACKERS : []) {
    const issue = await tracker.read(new URL(link));
    if (issue !== null) return `${issue.name} ${issue.title}\n\nLink: ${issue.link}\n\n${issue.description}`.trim();
  }
  const examples = TRACKERS.map(({ example }) => `  ${example}`).join("\n");
  throw new HiveError(`hive can't read a card from ${link}. It can from a link to an issue, such as:\n${examples}\nFor anything else, paste the card's text in place of the link.`);
}
