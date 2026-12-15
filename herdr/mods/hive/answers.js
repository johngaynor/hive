// What becomes of an answer on its way to a card. It imports nothing of
// Herdr's, so that the tests can run it.
//
// `sent` has the keys of the questions that were answered here. A card's next
// question has another key, so it can be answered as soon as it is read.

/** The statuses of a card that needs you with nothing to answer. */
const ALSO = ["See PR", "No PR", "Stuck"];

/** The card as it shows. One whose answer or resume is on its way is as good as running, though the panel has yet to read it so. */
export function shownAs(card, sent) {
  if (!isSent(card, sent)) return card;
  const text = card.asks ? "your answer is on its way" : "hive resume is on its way";
  return { ...card, status: "Working", text, asks: null, resume: null };
}

/** Whether `card` can be resumed, which is when hive resume goes on with it and none is on its way. */
export function mayResume(card, sent) {
  return Boolean(card.resume) && !sent.has(card.resume.key);
}

/**
 * What needs you: the questions in `cards`, the cards that wait for you with
 * nothing to answer, and `needs`, which is what the watch says needs you that
 * isn't a card. `count` is all of them, less the cards whose answer or resume is
 * on its way, by the keys in `sent`. A card of an older panel has no `resume` or
 * `link`, and a watch of one, like no watch at all, has no `needs`.
 */
export function needing(cards, sent, needs = []) {
  const questions = cards.filter(({ asks }) => asks);
  const also = cards.filter(({ asks, status }) => !asks && ALSO.includes(status));
  return { questions, also, needs, count: [...questions, ...also].filter((card) => !isSent(card, sent)).length + needs.length };
}

/** Whether `text` can be sent as the answer to what the card asks. */
export function maySend(card, sent, text) {
  return card.asks !== null && !isSent(card, sent) && text.trim() !== "";
}

/** Just after an update of the panel, a card can still be one that the version before it read, with no `asks` at all. */
function isSent({ asks, resume }, sent) {
  return sent.has(asks?.key) || sent.has(resume?.key);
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

/** Why `card` can't be resumed after all, by what was `read` since it was drawn, or null when it is still stuck the same. */
export function whyNotResumed({ cards, problem }, card) {
  if (problem) return `Couldn't read the card: ${problem}`;
  const now = cards.find(({ folder }) => folder === card.folder);
  if (now === undefined) return "The card is gone.";
  if (now.status === "Working") return "The card is running already.";
  if (!now.resume) return `The card can't be resumed now. It is ${now.status}: ${now.text}`;
  return now.resume.key === card.resume.key ? null : "The card has run since, and is stuck again. Read how it stands first.";
}

/** What went wrong with a resume that was sent a while ago, by what was `read` since, or null when hive has taken it. */
export function whyNotResumedYet(read, card) {
  if (read.problem) return `Couldn't see whether hive resumed the card: ${read.problem}`;
  return whyNotResumed(read, card) === null ? `hive hasn't resumed the card. Its tab, hive: ${card.name}, says why.` : null;
}
