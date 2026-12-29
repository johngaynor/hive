// What the tools answer_card and resume_card of hive remote do: hive answer or hive
// resume in a card's worktree, as a process of its own, only while the card still
// stands as it did when the app read it. The commands are those of the notifier's
// reply and Resume, so the same cards go on by them. The card then runs on by itself.
// Neither approves at a gate: answer_card refuses such a card, whatever the text is,
// and hive answer does too when an app has it run, since the card may come to a gate
// after the look at it here.

import type { Card } from "../card/overview.ts";
import { holdOf, readRun } from "../card/run-file.ts";
import { DoneAnyway } from "./acts.ts";
import { again, cantGive, tellEnd, withNow } from "./acting.ts";
import type { Acting } from "./acting.ts";
import { findCard, standsOf, wasAnswered, wholeOf } from "./card.ts";
import type { WholeCard } from "./card.ts";
import { readCards } from "./cards.ts";
import type { FoundCard } from "./cards.ts";
import { ToolFailed } from "./texts.ts";

const GATE = "Not answered: the card waits at a gate, and answer_card approves none. Ask for the approval with approve_card.";

/** One of the two ways to have a card go on. */
interface Way {
  /** The command's name, which also says in a text what hive was told to do. */
  does: "answer" | "resume";
  done: "answered" | "resumed";
  /** The command, or null when the card doesn't go on by it as it stands. */
  command: (card: Card) => string[] | null;
  /** Why it isn't the card's to go on with now, given how that stands, or null when it is. */
  refusal: (one: FoundCard, whole: WholeCard) => string | null;
  /** The text that the card is told, when it is told one. */
  text?: string;
}

/** Answers what the card asks that `asked` names, or tells it what to do differently when it is stuck, when it stands as `stands` says, and gives it as it stands then. Throws as goOn does. */
export function answerCard(asked: string, stands: string, text: string, on: Acting): Promise<WholeCard> {
  const command = ({ asks, answer }: Card) => {
    const way = asks ?? answer;
    return way && [...way.command, text];
  };
  const refusal = (one: FoundCard, whole: WholeCard) => {
    const { card } = one;
    if (card.yours) return withNow("Not answered: the human has the card's step.", whole);
    if (card.status === "Approve?") return GATE;
    if (stands !== standsOf(one)) return withNow(wasAnswered(one, stands) ? "Not answered: this was already answered." : "Not answered: the card no longer stands as it did.", whole);
    return command(card) === null ? withNow("Not answered: the card takes no answer as it stands.", whole) : null;
  };
  return goOn(asked, { does: "answer", done: "answered", command, refusal, text }, on);
}

/** Has the stuck card that `asked` names go on from where it stopped, when it stands as `stands` says, and gives it as it stands then. Throws as goOn does. */
export function resumeCard(asked: string, stands: string, on: Acting): Promise<WholeCard> {
  const command = ({ resume }: Card) => resume && resume.command;
  const refusal = (one: FoundCard, whole: WholeCard) => {
    if (one.card.yours) return withNow("Not resumed: the human has the card's step.", whole);
    if (stands !== standsOf(one)) return withNow("Not resumed: the card is no longer stuck where it was.", whole);
    return command(one.card) === null ? withNow("Not resumed: the card isn't stuck where it can go on.", whole) : null;
  };
  return goOn(asked, { does: "resume", done: "resumed", command, refusal }, on);
}

/** Has the card that `asked` names go on by `way`, and gives it as it stands then. Throws a ToolFailed that says why when it doesn't go on, and a DoneAnyway when it was told to, but can't be given, or isn't known to go on. Between the look at the card and the command, it may still move on. */
async function goOn(asked: string, { does, done, command, refusal, text }: Way, { of, says, run }: Acting): Promise<WholeCard> {
  const read = readCards();
  const one = findCard(asked, read);
  const { card } = one;
  const { folder } = card;
  of(card.name);
  const why = refusal(one, wholeOf(one, read.hidden));
  if (why !== null) throw new ToolFailed(why);

  const wasTold = text === undefined ? watchMarks(folder) : watchText(folder, text);
  const ended = await run(folder, command(card)!, "app");
  const { ok, isLate } = ended;
  tellEnd(ended, `hive ${does}`, folder, says);
  const late = `hive was told to ${does} the card, but didn't say within 2 minutes that it goes on`;
  let after: ReturnType<typeof again>;
  try {
    after = again(folder);
  } catch (error) {
    const what =
      ok ? `The card was ${done}, but hive can't give how it stands now.`
      : isLate ? `${late}, and hive can't give how the card stands now. It may still go on.`
      : `hive was told to ${does} the card, which ended with an error, and hive can't give how the card stands now.`;
    throw cantGive(what, error, folder, `hive ${does}`, says);
  }
  if (ok) return after.whole;
  if (isLate) throw new DoneAnyway(withNow(`${late}. It may still.`, after.whole));
  const told = wasTold();
  if (told === null) throw new DoneAnyway(withNow(`hive was told to ${does} the card, which ended with an error, and hive can't read the card's run, so it can't tell what came of that.`, after.whole));
  // While the card works, another hive has it, such as that of the same call made twice, and what it was told is from there.
  if (after.whole.status !== "Working" && told) throw new DoneAnyway(withNow(`The card was ${text === undefined ? "told to go on, but couldn't" : "given the answer, but couldn't go on"}. What hive remote prints says why.`, after.whole));
  throw new ToolFailed(refusal(after.one, after.whole) ?? withNow(`Not ${done}: hive couldn't ${does} the card. What hive remote prints says why.`, after.whole));
}

/** Looks at the card in `folder`, and gives back what tells whether hive resume has changed it since, or null when its run couldn't be read one of the two times. */
function watchMarks(folder: string): () => boolean | null {
  const before = marksOf(folder);
  return () => {
    const now = marksOf(folder);
    return before === null || now === null ? null : now !== before;
  };
}

/** Looks at the run in `folder`, and gives back what tells whether it was given `text` since, or null when it couldn't be read one of the two times. */
function watchText(folder: string, text: string): () => boolean | null {
  const before = timesTold(folder, text);
  return () => {
    const now = timesTold(folder, text);
    return before === null || now === null ? null : now > before;
  };
}

/** What hive resume changes of the card in `folder` before a step starts, as one text: that its last hand-off was resumed, that it is stopped no more, and which of its sub-issues are made. Null when the run can't be read. */
function marksOf(folder: string): string | null {
  try {
    const { resumed = false, slices = [] } = readRun(folder)!.handoffs.at(-1) ?? {};
    return JSON.stringify([resumed, holdOf(folder).isOn(), slices]);
  } catch {
    return null;
  }
}

/** How often the run in `folder` has `text` as an answer, or as what a stuck step is to do differently, each without the space around it, as hive answer keeps them. Null when the run can't be read. */
function timesTold(folder: string, text: string): number | null {
  try {
    const { handoffs, told = [] } = readRun(folder)!;
    return [...handoffs.flatMap(({ answers }) => answers), ...told.map(({ text }) => text)].filter((one) => one === text.trim()).length;
  } catch {
    return null;
  }
}
