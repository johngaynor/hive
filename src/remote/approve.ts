// What the tool approve_card of hive remote does: it keeps a request to approve a
// card that waits at a gate, for the notifier to send to the paired Telegram chat.
// It approves nothing itself. The human confirms outside the app, since what the app
// reads can steer its model, and a question in the app's own chat doesn't stop that.
//
// Also has what start_card shares with it: when nothing more can be asked.

import { pullOf } from "../card/events.ts";
import { plain } from "../plain.ts";
import { notifierOf, pairedChat, pairedPerson } from "../runner/reach.ts";
import { withNow } from "./acting.ts";
import type { Act } from "./acts.ts";
import { MINUTES, MOST, keepRequest, waitingRequests } from "./approvals.ts";
import type { Request } from "./approvals.ts";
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
  refuseUnaskable(read, (request) => request.tool === undefined && request.worktree === card.folder, "an approval of this card");

  asks(keepRequest({
    card: card.name,
    label: card.id ?? card.name,
    title: plain(card.title),
    worktree: card.folder,
    key: card.asks.key,
    text: plain(last.text),
    issue: card.issue,
    pull: pullOf({ folder: card.folder, handoffs: run.handoffs }),
  }));
  return `Asked. The approval waits for you to confirm it in Telegram, for ${MINUTES} minutes.`;
}

/** Throws a ToolFailed that says why when nobody could confirm a request in Telegram, when one waits already that `isSame` says is the same, which `what` names, or when as many wait as may at once. `read` is the cards as they stand now. The caller is to keep its request right after this, with no wait in between. */
export function refuseUnaskable({ found }: Pick<ReturnType<typeof readCards>, "found">, isSame: (request: Request) => boolean, what: string): void {
  const chat = pairedChat();
  if (chat === null) throw new ToolFailed("Not asked: no Telegram chat is paired with hive.");
  if ("not" in pairedPerson(chat)) throw new ToolFailed("Not asked: hive doesn't know who paired its Telegram chat, so nobody can confirm it there. Pair the chat again with hive notifier unpair and hive notifier pair.");
  if (notifierOf() === null) throw new ToolFailed("Not asked: hive's notifier doesn't run.");
  const waiting = waitingRequests(found.map(({ card }) => card));
  if (waiting.some(isSame)) throw new ToolFailed(`Not asked: ${what} already waits for you.`);
  if (waiting.length >= MOST) throw new ToolFailed(`Not asked: ${MOST} requests already wait for you.`);
}
