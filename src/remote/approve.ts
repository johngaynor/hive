// What the tool approve_card of hive remote does: it keeps a request to approve a
// card that waits at a gate, for the notifier to send to the paired Telegram chat.
// It approves nothing itself. The human confirms outside the app, since what the app
// reads can steer its model, and a question in the app's own chat doesn't stop that.

import { pullOf } from "../card/events.ts";
import { plain } from "../plain.ts";
import { notifierOf, pairedChat, pairedPerson } from "../runner/reach.ts";
import { withNow } from "./acting.ts";
import type { Act } from "./acts.ts";
import { MINUTES, MOST, keepApproval, waitingApprovals } from "./approvals.ts";
import { findCard, knowsStep, standsOf, wholeOf } from "./card.ts";
import { readCards } from "./cards.ts";
import { ToolFailed } from "./texts.ts";

/** Asks the human to approve the card that `asked` names, when it waits at a gate and stands as `stands` says, and says that it has. Throws a ToolFailed that says why when it doesn't ask. Nothing here waits, so that no other call comes between the look at what waits already and the request that it keeps. */
export function approveCard(asked: string, stands: string, { of, asks }: Pick<Act, "of" | "asks">): string {
  const read = readCards();
  const one = findCard(asked, read);
  const { card, last, run } = one;
  of(card.name);
  const elsewhere = (why: string) => new ToolFailed(withNow(`Not asked: ${why}`, wholeOf(one, read.hidden)));
  if (card.status !== "Approve?" || card.asks === null || last === null || run === null) {
    throw elsewhere(knowsStep(card) ? "the card doesn't wait at a gate." : "hive can't read the card, so it can't tell whether it waits at a gate.");
  }
  if (stands !== standsOf(one)) throw elsewhere("the card no longer stands as it did.");

  const chat = pairedChat();
  if (chat === null) throw new ToolFailed("Not asked: no Telegram chat is paired with hive.");
  if ("not" in pairedPerson(chat)) throw new ToolFailed("Not asked: hive doesn't know who paired its Telegram chat, so nobody can confirm it there. Pair the chat again with hive notifier unpair and hive notifier pair.");
  if (notifierOf() === null) throw new ToolFailed("Not asked: hive's notifier doesn't run.");
  const waiting = waitingApprovals(read.found.map(({ card }) => card));
  if (waiting.some(({ worktree }) => worktree === card.folder)) throw new ToolFailed("Not asked: an approval of this card already waits for you.");
  if (waiting.length >= MOST) throw new ToolFailed(`Not asked: ${MOST} requests already wait for you.`);

  const { id } = keepApproval({
    card: card.name,
    label: card.id ?? card.name,
    title: plain(card.title),
    worktree: card.folder,
    key: card.asks.key,
    text: plain(last.text),
    issue: card.issue,
    pull: pullOf({ folder: card.folder, handoffs: run.handoffs }),
  });
  asks(id);
  return `Asked. The approval waits for you to confirm it in Telegram, for ${MINUTES} minutes.`;
}
