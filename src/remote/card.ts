// What the tool get_card of hive remote gives: all of how one card stands, with
// what it asks or why it is stuck. The card is one of those that list_cards gives,
// and each field is picked by itself here too.

import type { Card } from "../card/overview.ts";
import { asListed, lastOf, readCards, saidIn, shownOrNull } from "./cards.ts";
import type { FoundCard, ListedCard } from "./cards.ts";
import { ToolFailed, cut, ownLineAnd } from "./texts.ts";
import type { Hidden } from "./texts.ts";

/** A card, as the tool gives it. */
interface WholeCard extends ListedCard {
  /** The step that it stands on, or null when it stands on none. */
  step: string | null;
  /** All that it asks, or null when it waits for no answer. */
  asks: string | null;
  /** Why it is stuck or has no pull request, or null when it is neither. */
  stuck: string | null;
  /** In US dollars, or null when the log doesn't say. */
  cost: number | null;
  issueLink: string | null;
  /** Null too while no watch runs that has seen the pull request. */
  pullLink: string | null;
}

/** The one card whose issue is `asked`, in capitals or not, or whose worktree has that name. Throws a ToolFailed when there is none, or several, and as readCards does. */
export function getCard(asked: string): WholeCard {
  const { found, unread, hidden } = readCards();
  const matching = found.filter(({ card }) => card.name === asked || card.id?.toLowerCase() === asked.toLowerCase());
  if (matching.length > 1) throw new ToolFailed(cut([`${matching.length} cards have that issue or worktree name:`, ...matching.map((one) => nameOf(one, hidden))].join("\n")));
  const [one] = matching;
  if (one === undefined) {
    // A card with no factory is one whose run couldn't be read, or that has none, so its issue may be the one that is asked for.
    const unsure = found.filter(({ card }) => card.factory === null).map((one) => asListed(one, hidden)).map(({ space, repo, name, line }) => ({ space, repo, card: name, why: line }));
    const missed = [...unsure, ...unread].map(({ space, repo, card, why }) => `- the ${card === null ? "" : `card ${card} in the `}${repo === null ? "" : `repo ${repo} of the `}space ${space}: ${why}`);
    throw new ToolFailed(cut(["No card has that issue or worktree name.", ...(missed.length === 0 ? [] : ["It may be in what hive can't read:", ...missed])].join("\n")));
  }
  const { card } = one;
  const shownCard = asListed(one, hidden);
  return {
    ...shownCard,
    step: shownOrNull(stepOf(card), hidden),
    asks: shownOrNull(card.asks?.text ?? null, hidden),
    stuck: card.status === "Stuck" || card.status === "No PR" ? whyStuck(card, shownCard.line, hidden) : null,
    cost: card.cost,
    issueLink: shownOrNull(card.issue, hidden),
    pullLink: shownOrNull(card.link, hidden),
  };
}

/** The card in the list of those that `asked` could mean. */
function nameOf(one: FoundCard, hidden: Hidden): string {
  const { issue, name, repo, space } = asListed(one, hidden);
  return `- ${issue ?? "no issue"}, ${name}, in the repo ${repo} of the space ${space}`;
}

/** The step that the card stands on, or null when it has been through all of them, has merged, which can be before its last step, or was broken down and only that is to be finished. */
function stepOf({ status, steps, at, resume }: Card): string | null {
  if (status === "Finished" || resume?.step === null) return null;
  return steps[at] ?? null;
}

/** The card's `line`, and after it all that its last step said, where the card has that in `said`, which one with no pull request hasn't. After a crash `said` has hive's own reason in place of that, whose later lines may name a command to run on this computer, and `line` has its first. */
function whyStuck(card: Card, line: string, hidden: Hidden): string {
  const said = card.said?.text;
  return said === undefined || said !== lastOf(card)?.text ? line : ownLineAnd(card.text, saidIn(card), said, hidden);
}
