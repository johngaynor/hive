// What the tool get_card of hive remote gives: all of how one card stands, with
// what it asks or why it is stuck. The card is one of those that list_cards gives,
// and each field is picked by itself here too.

import type { Card } from "../card/overview.ts";
import { asListed, readCards, saidIn, shownOrNull } from "./cards.ts";
import type { FoundCard, ListedCard } from "./cards.ts";
import { withoutCommands } from "./handoff.ts";
import { ToolFailed, cut, ownLineAnd, shown } from "./texts.ts";
import type { Hidden } from "./texts.ts";

/** A card, as the tool gives it. */
interface WholeCard extends ListedCard {
  /** The step that it stands on, or null when it stands on none, or hive can't tell. */
  step: string | null;
  /** All that it asks, or null when it waits for no answer. */
  asks: string | null;
  /** Why it is stuck or has no pull request, or null when it is neither. */
  stuck: string | null;
  /** In US dollars, or null when the log doesn't say, or when its run couldn't be read. */
  cost: number | null;
  /** Null too when its run couldn't be read. */
  issueLink: string | null;
  /** Only of a card that waits on its pull request, and that a watch which runs now has seen. Null also when a card that went back to a step has one. */
  pullLink: string | null;
}

/** The one card that `asked` names, as the tool gives it. `read` is what readCards gives, and nothing is read after it, so all of the answer is of one moment. Throws a ToolFailed as findCard and readCards do. */
export function getCard(asked: string, read = readCards()): WholeCard {
  const { hidden } = read;
  const one = findCard(asked, read);
  const { card, last } = one;
  const shownCard = asListed(one, hidden);
  return {
    ...shownCard,
    step: shownOrNull(stepOf(card), hidden),
    // What it asks starts with its last hand-off, which hive may have added commands to.
    asks: card.asks === null || last === null ? null : shown(`${withoutCommands(last, hidden)}${card.asks.text.slice(last.text.length)}`, hidden),
    stuck: card.status === "Stuck" || card.status === "No PR" ? whyStuck(one, shownCard.line, hidden) : null,
    cost: card.cost,
    issueLink: shownOrNull(card.issue, hidden),
    pullLink: shownOrNull(card.link, hidden),
  };
}

/** The one card of those in `read` whose issue is `asked`, in capitals or not, or whose worktree has that name. Throws a ToolFailed when there is none, or several. */
export function findCard(asked: string, { found, unread, hidden }: ReturnType<typeof readCards>): FoundCard {
  const matching = found.filter(({ card }) => card.name === asked || card.id?.toLowerCase() === asked.toLowerCase());
  if (matching.length > 1) throw new ToolFailed(cut([`${matching.length} cards have that issue or worktree name:`, ...matching.map((one) => nameOf(one, hidden))].join("\n")));
  const [one] = matching;
  if (one === undefined) {
    // A card with no factory is one whose run couldn't be read, or that has none, so its issue may be the one that is asked for.
    const unsure = found.filter(({ card }) => card.factory === null).map((one) => asListed(one, hidden)).map(({ space, repo, name, line }) => ({ space, repo, card: name, why: line }));
    const missed = [...unsure, ...unread].map(({ space, repo, card, why }) => `- the ${card === null ? "" : `card ${card} in the `}${repo === null ? "" : `repo ${repo} of the `}space ${space}: ${why}`);
    throw new ToolFailed(cut(["No card has that issue or worktree name.", ...(missed.length === 0 ? [] : ["It may be in what hive can't read:", ...missed])].join("\n")));
  }
  return one;
}

/** The card in the list of those that `asked` could mean. */
function nameOf(one: FoundCard, hidden: Hidden): string {
  const { issue, name, repo, space } = asListed(one, hidden);
  return `- ${issue ?? "no issue"}, ${name}, in the repo ${repo} of the space ${space}`;
}

/** The step that the card stands on, or null when it has been through all of them, has merged, which can be before its last step, or was broken down and only that is to be finished, or when its run or factory couldn't be read. */
function stepOf({ status, steps, at, resume }: Card): string | null {
  if (status === "Finished" || resume?.step === null) return null;
  return steps[at] ?? null;
}

/** The card's `line`, and after it all that its last step said, without the commands that hive added to that, where the card has that in `said`, which one with no pull request hasn't. After a crash `said` has hive's own reason in place of that, whose later lines may name a command to run on this computer, and `line` has its first. */
function whyStuck(one: FoundCard, line: string, hidden: Hidden): string {
  const { card, last } = one;
  return last === null || card.said?.text !== last.text ? line : ownLineAnd(card.text, saidIn(one), withoutCommands(last, hidden), hidden);
}
