// What the tool get_card of hive remote gives: all of how one card stands, with
// what it asks or why it is stuck. The card is one of those that list_cards gives,
// and each field is picked by itself here too. The tools that act give a card so as
// well.

import { createHash } from "node:crypto";
import { askKey } from "../card/overview.ts";
import type { Card } from "../card/overview.ts";
import { HiveError } from "../error.ts";
import { readSeen } from "../watch/file.ts";
import type { Seen } from "../watch/file.ts";
import { waitingRequests } from "./approvals.ts";
import { asListed, readCards, saidIn, shownOrNull } from "./cards.ts";
import type { FoundCard, ListedCard } from "./cards.ts";
import { withoutCommands } from "./handoff.ts";
import { ToolFailed, cut, ownLine, ownLineAnd, shown } from "./texts.ts";
import type { Hidden } from "./texts.ts";

/** A card, as the tool gives it. */
export interface WholeCard extends ListedCard {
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
  /** What a watch last saved of it, whether one runs now or not. Null when none has, when its run has another number of hand-offs now, or when that can't be told. So it can be from before the card was answered or resumed. */
  pull: {
    /** How its pull request stood then, or null when GitHub couldn't be asked. */
    state: Seen["pull"];
    /** The first line of what the watch said. */
    says: string;
    needs_you: boolean;
    /** When the watch looked, in UTC. */
    seen: string;
  } | null;
  /** While an approval that approve_card asked for waits for the human: when that lapses, in UTC. */
  waits_for_you: { lapses: string } | null;
  /** Another text once the card has moved on, as standsOf says, which a tool that acts on the card is given back. */
  stands: string;
}

/** The one card that `asked` names, as the tool gives it. `read` is what readCards gives, and nothing of the card is read after it, so all of the answer is of one moment, but for whether an approval waits and what a watch last said. Throws a ToolFailed as findCard and readCards do. */
export function getCard(asked: string, read = readCards()): WholeCard {
  return wholeOf(findCard(asked, read), read.hidden);
}

/** The card as the tool gives it. */
export function wholeOf(one: FoundCard, hidden: Hidden): WholeCard {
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
    pull: pullOf(one, hidden),
    waits_for_you: waitsOf(card),
    stands: standsOf(one),
  };
}

/** What tells whether the card still stands as it did: another text once its status, its step, what it asks or how many hand-offs it has is another, and also when another run is in its worktree. It is a hash, since what it asks can be long, and its key has the worktree's path. With `isStepKnown` false, it is what it would be while hive can't tell the step, which is another text than that of a card on no step. It then goes by what moves the card with no new hand-off: the human's answers to the last one, and the note that the watch puts on that as it sends the card back. Of a stuck card it goes by when it got stuck too, as the key of its resume does, since one that went on and crashed again has the same hand-offs. */
export function standsOf({ card, run }: FoundCard, isStepKnown = knowsStep(card)): string {
  const last = run?.handoffs.at(-1);
  const step = isStepKnown ? stepOf(card) : [last?.answers, last?.note];
  return hashOf({ folder: card.folder, started: run?.started ?? null, status: card.status, step, asks: card.asks, handoffs: run?.handoffs.length ?? null, stop: card.resume?.key ?? null });
}

/** Whether `stands` is what standsOf gave while the card asked a question of its run that has been answered since. */
export function wasAnswered({ card: { folder }, run }: FoundCard, stands: string): boolean {
  if (run === null) return false;
  const { started } = run;
  return run.handoffs.some(({ step, text, needsHuman, answers }, i) => {
    const handoffs = i + 1;
    return needsHuman === true && answers.length > 0 && stands === hashOf({ folder, started: started ?? null, status: "Asking", step, asks: { key: askKey(folder, started, handoffs, 0), text }, handoffs, stop: null });
  });
}

function hashOf({ folder, started, status, step, asks, handoffs, stop }: { folder: string; started: string | null; status: Card["status"]; step: unknown; asks: Pick<NonNullable<Card["asks"]>, "key" | "text"> | null; handoffs: number | null; stop: string | null }): string {
  const parts = [folder, started, status, step, asks?.key ?? null, asks?.text ?? null, handoffs, stop];
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 16);
}

/** What a watch last saved of the card, or null when none has looked at it, when its run has another number of hand-offs now, or can't be read at all, or when the watch's note can't be read. */
function pullOf(one: FoundCard, hidden: Hidden): WholeCard["pull"] {
  const { card, run } = one;
  if (run === null) return null;
  try {
    const seen = readSeen(card.folder);
    if (seen === null || seen.handoffs !== run.handoffs.length) return null;
    return { state: seen.pull, says: ownLine(seen.text, saidIn(one, seen.text), hidden), needs_you: seen.needsYou, seen: seen.at.toISOString() };
  } catch {
    return null; // The rest of how it stands counts all the same.
  }
}

/** When the approval that waits for the human lapses, of the gate that the card is at, or null when none waits, or what waits can't be read. */
function waitsOf(card: Card): WholeCard["waits_for_you"] {
  try {
    const one = waitingRequests([card]).find((request) => request.tool === undefined && request.worktree === card.folder);
    return one === undefined ? null : { lapses: one.lapses };
  } catch (error) {
    if (error instanceof HiveError) return null; // The rest of how it stands counts all the same, also to stop it.
    throw error;
  }
}

/** Whether hive can tell which step the card is on, if any. It can't while it can't read the card's run or factory, and the card has no steps then. */
export function knowsStep({ steps }: Card): boolean {
  return steps.length > 0;
}

/** The one card of those in `read` whose issue is `asked`, in capitals or not, or whose worktree has that name. Throws a ToolFailed when there is none, or several. */
export function findCard(asked: string, read: ReturnType<typeof readCards>): FoundCard {
  const { found, hidden } = read;
  const matching = found.filter(({ card }) => card.name === asked || card.id?.toLowerCase() === asked.toLowerCase());
  if (matching.length > 1) throw new ToolFailed(cut([`${matching.length} cards have that issue or worktree name:`, ...matching.map((one) => nameOf(one, hidden))].join("\n")));
  const [one] = matching;
  if (one === undefined) throw noCard(read);
  return one;
}

/** Says that no card of those in `read` is the one that is asked for, and what couldn't be read, where it may be. */
export function noCard({ found, unread, hidden }: ReturnType<typeof readCards>): ToolFailed {
  // A card with no factory is one whose run couldn't be read, or that has none, so its issue may be the one that is asked for.
  const unsure = found.filter(({ card }) => card.factory === null).map((one) => asListed(one, hidden)).map(({ space, repo, name, line }) => ({ space, repo, card: name, why: line }));
  const missed = [...unsure, ...unread].map(({ space, repo, card, why }) => `- the ${card === null ? "" : `card ${card} in the `}${repo === null ? "" : `repo ${repo} of the `}space ${space}: ${why}`);
  return new ToolFailed(cut(["No card has that issue or worktree name.", ...(missed.length === 0 ? [] : ["It may be in what hive can't read:", ...missed])].join("\n")));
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
