// What the tool stop_card of hive remote does: hive stop in a card's worktree, as a
// process of its own, only while the card works and still stands as it did when the
// app read it. It gives the card as get_card does, or says why not.

import { holdOf } from "../card/run-file.ts";
import { stopWay } from "../card/stop-way.ts";
import { again, cantGive, withNow } from "./acting.ts";
import type { Acting } from "./acting.ts";
import { DoneAnyway } from "./acts.ts";
import { findCard, knowsStep, standsOf, wholeOf } from "./card.ts";
import type { WholeCard } from "./card.ts";
import { readCards } from "./cards.ts";
import type { FoundCard } from "./cards.ts";
import { ToolFailed } from "./texts.ts";

const THEIRS = "Not stopped: the human has the card's step, so there is nothing to stop.";
const MOVED = "Not stopped: the card is no longer working where it was.";

/** Stops the card that `asked` names, when it stands as `stands` says, and gives it as it stands then. Throws a ToolFailed that says why when it doesn't stop it, and a DoneAnyway when it did, but can't give it. Between the look at the card and the stop, it may still move on. */
export async function stopCard(asked: string, stands: string, { of, says, run }: Acting): Promise<WholeCard> {
  const read = readCards();
  const one = findCard(asked, read);
  const { card } = one;
  of(card.name);
  const whole = wholeOf(one, read.hidden);
  const elsewhere = whyElsewhere(one, stands);
  const way = stopWay(card, elsewhere === null);
  if (way === "theirs") throw new ToolFailed(withNow(THEIRS, whole));
  if (way === "moved") throw new ToolFailed(withNow(elsewhere ?? MOVED, whole));

  const hold = holdOf(card.folder); // Got first, since it runs git, which can't run there once the worktree has gone.
  const { ok, said } = await run(card.folder, way.command, "app");
  if (!ok) says(`hive stop ended with an error in ${card.folder}: ${said}`);
  let after: ReturnType<typeof again>;
  try {
    after = again(card.folder);
  } catch (error) {
    if (!ok && !hold.isOn()) throw error;
    throw cantGive(`The card was ${ok ? "stopped" : "told to stop"}, but hive can't give how it stands now.`, error, card.folder, "hive stop", says);
  }
  if (ok) return after.whole;
  const isWorking = after.one.card.status === "Working";
  if (after.one.card.yours) throw new ToolFailed(withNow(THEIRS, after.whole));
  if (hold.isOn()) {
    if (!isWorking) return after.whole; // It was stopped all the same, as when GitHub may still merge its pull request.
    throw new DoneAnyway(withNow("The card was told to stop, but it hasn't ended yet.", after.whole));
  }
  throw new ToolFailed(withNow(whyElsewhere(after.one, stands) ?? "Not stopped: hive couldn't stop the card. What hive remote prints says why.", after.whole));
}

/** Why the card isn't known to be working where `stands` says, or null when it is. While hive can't read its factory, or something else changed its run, hive can't tell its step, though it may still be the same one. A `stands` from then says so, and is still good once hive can tell the step again, unless the card has moved on since. */
function whyElsewhere(one: FoundCard, stands: string): string | null {
  if (one.card.status !== "Working") return MOVED;
  if (one.run === null) return "Not stopped: hive can't read the card's run, so it can't tell whether the card is where it was.";
  if (stands === standsOf(one) || stands === standsOf(one, false)) return null;
  return knowsStep(one.card) ? MOVED : "Not stopped: hive can't tell which step the card is on, so it can't tell whether the card is where it was.";
}

