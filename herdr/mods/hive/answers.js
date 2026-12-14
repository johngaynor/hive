// What becomes of an answer on its way to a card. It imports nothing of
// Herdr's, so that the tests can run it.
//
// `sent` has the keys of the questions that were answered here. A card's next
// question has another key, so it can be answered as soon as it is read.

/** The card as it shows. One whose answer is on its way is as good as running, though the panel has yet to read it so. */
export function shownAs(card, sent) {
  return isSent(card, sent) ? { ...card, status: "Working", text: "your answer is on its way", asks: null } : card;
}

/** Whether `text` can be sent as the answer to what the card asks. */
export function maySend(card, sent, text) {
  return card.asks !== null && !isSent(card, sent) && text.trim() !== "";
}

/** Just after an update of the panel, a card can still be one that the version before it read, with no `asks` at all. */
function isSent({ asks }, sent) {
  return sent.has(asks?.key);
}

/** Why `card` can't be answered after all, by what was `read` since it was drawn, or null when it still asks the same. */
export function whyNot({ cards, problem }, card) {
  if (problem) return `Couldn't read the card: ${problem}`;
  const now = cards.find(({ folder }) => folder === card.folder);
  if (now === undefined) return "The card is gone.";
  if (now.status === "Working") return "The card is running already.";
  if (now.asks === null) return `The card no longer waits for an answer. It is ${now.status}: ${now.text}`;
  return now.asks.key === card.asks.key ? null : "The card asks something else now. Read that first.";
}

/** What went wrong with an answer that was sent a while ago, by what was `read` since, or null when hive has taken it. */
export function whyNotTaken(read, card) {
  if (read.problem) return `Couldn't see whether hive took the answer: ${read.problem}`;
  return whyNot(read, card) === null ? `hive hasn't taken the answer. Its tab, hive: ${card.name}, says why.` : null;
}
