// What the tool get_card_handoffs of hive remote gives: the last hand-offs of one
// card's current run. Each field is picked by itself here too, since a hand-off also
// has sessions, costs, commits, findings and slices.

import { readRun } from "../card/run-file.ts";
import type { Handoff } from "../card/run-types.ts";
import { findCard } from "./card.ts";
import { readCards } from "./cards.ts";
import { withoutCommands } from "./handoff.ts";
import { readOrFail } from "./log.ts";
import { ToolFailed, shown, shownOrNull } from "./texts.ts";
import type { Hidden } from "./texts.ts";

/** A hand-off, as the tool gives it. */
interface GivenHandoff {
  step: string;
  /** What the step handed on, asked or failed with, or hive's own words of one that an older hive skipped. */
  text: string;
  /** Where the step sent the card, or null when it wasn't done. */
  next: string | null;
  /** Whether the step itself stopped to ask the human, which a gate after it doesn't count as. */
  asked_you: boolean;
  /** What the human said to what it asked, at its gates, or of its breakdown into sub-issues while that wasn't finished. */
  answers: string[];
  /** What the watch sent the card back for after it, or null. */
  note: string | null;
}

/** The last `count` hand-offs of the current run of the card that `asked` names, the oldest first, and how many that has in all. Throws a ToolFailed as findCard and readCards do, and when the run can't be read or there is none. */
export function getCardHandoffs(asked: string, count = 5): { handoffs: GivenHandoff[]; of: number } {
  const read = readCards();
  const { hidden } = read;
  const { folder } = findCard(asked, read).card;
  const run = readOrFail("run", () => readRun(folder), hidden); // Not the one that findCard gives, which may be one that hive didn't save so.
  if (run === null) throw new ToolFailed("hive can't read the card's run: there is none, as when its start was cut off.");
  return { handoffs: run.handoffs.slice(-count).map((handoff) => asGiven(handoff, hidden)), of: run.handoffs.length };
}

function asGiven(handoff: Handoff, hidden: Hidden): GivenHandoff {
  const { step, next, needsHuman, answers, note } = handoff;
  return {
    step: shown(step, hidden),
    text: shown(withoutCommands(handoff, hidden), hidden),
    next: shownOrNull(next, hidden),
    asked_you: needsHuman === true,
    answers: answers.map((answer) => shown(answer, hidden)),
    note: shownOrNull(note?.text ?? null, hidden),
  };
}
