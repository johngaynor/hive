// What becomes of an answer on its way to a card. It imports nothing of
// Herdr's, so that the tests can run it.
//
// `sent` has the keys of what was answered here: a question, or a stuck card,
// which was resumed or told what to do differently. A card's next question, and
// the next time it is stuck, has another key, so it can be answered as soon as
// it is read. Resuming a stuck card and telling it something share one key, so
// that only one of them is sent.

/** The statuses of a card that needs you, in the order of the rows of the tile Needs you. The tile Pipeline goes by them too. */
export const NEEDS = ["Asking", "Approve?", "Stuck", "See PR", "No PR"];
/** The statuses of a card that needs you with no question to answer. */
const ALSO = ["See PR", "No PR", "Stuck"];

/** The card as it shows. One whose answer or resume is on its way is as good as running, though the panel has yet to read it so. `sent` is a map, with the text of each answer by its key, or null for a resume. */
export function shownAs(card, sent) {
  if (!isSent(card, sent)) return card;
  const resumed = !card.asks && sent.get(card.resume.key) === null;
  const text = resumed ? "hive resume is on its way" : "your answer is on its way";
  return { ...card, status: "Working", text, asks: null, resume: null, answer: null, stop: null };
}

/**
 * Whether the card can be stopped now, and why its last stop failed, or null.
 * `presses` is a map of the last press of Stop on each card, by the card's key:
 * the `pid` of the hive that ran it then, and once hive stop has ended, when it
 * `ended`, and `why` if it failed.
 *
 * A press counts for the hive it was made under, and once that is gone for the
 * agent it left, which takes longer to end. A stop that has ended counts only
 * until the card's next step begins, since a watch runs the card again as the
 * same process.
 */
export function stopOf({ stop, pid, since }, presses) {
  const press = stop ? presses.get(stop.key) : undefined;
  const counts = press !== undefined && (pid === press.pid || pid === null) && !(press.ended < since);
  if (!counts) return { can: Boolean(stop), why: null };
  return { can: Boolean(press.why), why: press.why ?? null };
}

/** Whether `card` can be resumed, which is when hive resume goes on with it and nothing is on its way. */
export function mayResume(card, sent) {
  return Boolean(card.resume) && !isSent(card, sent);
}

/** Whether the stuck `card` can be told `text`, which is what to do differently. */
export function mayTell(card, sent, text) {
  return Boolean(card.answer) && !isSent(card, sent) && text.trim() !== "";
}

/**
 * What needs you: the questions in `cards`, the cards that wait for you with
 * no question, and `needs`, which is what the watch says needs you that isn't a
 * card. `count` is all of them, less the cards whose answer or resume is on its
 * way, by the keys in `sent`. A card of an older panel has no `resume` or `link`,
 * and a watch of one, like no watch at all, has no `needs`.
 */
export function needing(cards, sent, needs = []) {
  const questions = cards.filter(({ asks }) => asks);
  const also = cards.filter(({ asks, status }) => !asks && ALSO.includes(status));
  return { questions, also, needs, count: [...questions, ...also].filter((card) => !isSent(card, sent)).length + needs.length };
}

/** The questions and the other cards as the Dashboard has them, with the one in `folder` taken out as `first`, or null when it is none of them. */
export function withFirst({ questions, also, needs }, folder) {
  const first = [...questions, ...also].find((card) => card.folder === folder) ?? null;
  const rest = (cards) => cards.filter((card) => card !== first);
  return { first, questions: rest(questions), also: rest(also), needs };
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

/** Why the stuck `card` can't be resumed after all, or answered, as `of` says, by what was `read` since it was drawn, or null when it is still stuck the same. */
export function whyNotResumed({ cards, problem }, card, of) {
  if (problem) return `Couldn't read the card: ${problem}`;
  const now = cards.find(({ folder }) => folder === card.folder);
  if (now === undefined) return "The card is gone.";
  if (now.status === "Working") return "The card is running already.";
  if (!now[of]) return `The card can't be ${of === "resume" ? "resumed" : "answered"} now. It is ${now.status}: ${now.text}`;
  return now[of].key === card[of].key ? null : "The card has run since, and is stuck again. Read how it stands first.";
}

/** What went wrong with a resume, or an answer to a stuck card, that was sent a while ago, by what was `read` since, or null when hive has taken it. */
export function whyNotResumedYet(read, card, of) {
  const [took, hasNot] = of === "resume" ? ["resumed the card", "resumed the card"] : ["took the answer", "taken the answer"];
  if (read.problem) return `Couldn't see whether hive ${took}: ${read.problem}`;
  return whyNotResumed(read, card, of) === null ? `hive hasn't ${hasNot}. Its tab, hive: ${card.name}, says why.` : null;
}
