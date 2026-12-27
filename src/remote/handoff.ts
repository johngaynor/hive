// Gives a card's hand-off without the commands that hive adds to it. Where a step
// gave cards for failed cases, hive writes at the end of its text what became of
// each, with how to start it, or why something failed, which may name commands to
// run on this computer. That part is made anew here from what the hand-off keeps
// of the cards. What the step itself said stays, with the commands in it.

import { linked } from "../card/card.ts";
import type { CardPut, CaseCard, Handoff } from "../card/run-types.ts";
import { cardsShown } from "../card/step.ts";
import { reason } from "./texts.ts";
import type { Hidden } from "./texts.ts";

/** The text of the hand-off with nothing that hive added but what became of its cards. It isn't fit to give until shown has seen to it. */
export function withoutCommands({ text, cards = [], blocking }: Handoff, hidden: Hidden): string {
  if (cards.length === 0) return text; // Only beside cards does hive add any.
  const { at, label } = lastShown(text, cards);
  // In a text that shows the cards some other way, as an older hive's may, there is no telling where what hive added starts.
  const own = at === -1 ? `${text.split("\n", 1)[0]!}\n\n${LEFT_OUT}` : text.slice(0, at);
  const blocked = blocking?.why?.split("\n").map((why) => reason(why, hidden)).join("\n");
  const heads = cards.map((_, i) => (cards.length === 1 ? "The card" : `Card ${i + 1} of ${cards.length}`));
  return [own, ...cards.map((card, i) => cardGiven(card, heads[i]!, label, hidden)), ...(blocked === undefined ? [] : [blocked])].join("\n\n");
}

const LEFT_OUT = "(The rest of this text is left out, since hive can't tell there what it added itself.)";

/** How cardsShown of step.ts names the label that a step gives its cards. Wherever it names it, it does so in one of these ways at least. */
const LABELS = [/ to make, with the label (.*):$/gm, /, since there is no label (.*) there, and hive makes none\.$/gm, / and not at the one that the label (.*) leads to, since hive run /g];

/** Where hive shows the cards in the text, or -1 when it shows them in another way than this hive does, and the label that it names there. That is the last place where all of them stand, as putCards of run.ts has it, since the step may quote an earlier hand-off before it. Only the text has the label, so each that is anywhere in it is tried, and none, for cards that are shown without it. */
function lastShown(text: string, cards: CaseCard[]): { at: number; label: string | undefined } {
  const labels = new Set(LABELS.flatMap((named) => [...text.matchAll(named)].map(([, label]) => label)));
  let last: ReturnType<typeof lastShown> = { at: -1, label: undefined };
  for (const label of [undefined, ...labels]) {
    const at = text.lastIndexOf(cardsShown(cards, label ?? ""));
    if (at !== -1 && at >= last.at) last = { at, label };
  }
  return last;
}

/** What became of a card, in fewer words than cardShown of step.ts has: with no command and not where its own card runs, and with only the first sentence of why it is in no issue. `label` is the one that it is to have, when the hand-off's text says that. */
function cardGiven({ title, text, put }: CaseCard, head: string, label: string | undefined, hidden: Hidden): string {
  const whole = `${head} to make${label === undefined ? "" : `, with the label ${label}`}:\n\n${title}\n\n${text}`;
  if (put === undefined || "printed" in put) return whole;
  if ("why" in put) return `${whole}\n\nhive couldn't put it in an issue. ${reason(put.why, hidden)}`;
  return [`${head}, ${title}:`, `${WHERE[put.how]}: ${linked(put.issue)}`, ...startGiven(put)].join("\n");
}

const WHERE = {
  made: "hive made it an issue",
  added: "hive added it as a comment to the open issue for its case",
  before: "This run put the same case in an issue already",
};

/** What is to know of the labels of an issue that hive made, and what came of the start of its card. Why that failed is left out, since it can be all that a command printed. */
function startGiven(put: Extract<CardPut, { how: string }>): string[] {
  if (put.how !== "made") return [];
  const { labelled, readsLabels, start } = put;
  const unlabelled = labelled ? [] : ["It has no label."];
  if (start === undefined) return [...unlabelled, ...(readsLabels ? [] : ["hive reads no labels of such an issue, so its card starts at the factory's first step."])];
  if ("started" in start) return [...unlabelled, `Its card has started at ${start.started}.`];
  if ("elsewhere" in start) return [...unlabelled, "Something else has started its card already."];
  return [...unlabelled, start.folder === undefined ? "hive couldn't start its card." : "Its card has its worktree, but hive couldn't run it there."];
}
