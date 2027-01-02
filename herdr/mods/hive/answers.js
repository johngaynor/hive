// What becomes of an answer on its way to a card. It imports nothing of
// Herdr's, so that the tests can run it.
//
// `sent` has the keys of what was answered here: a question, or a stuck card,
// which was resumed or told what to do differently. A card's next question, and
// the next time it is stuck, has another key, so it can be answered as soon as
// it is read. Resuming a stuck card and telling it something share one key, so
// that only one of them is sent.

/** The statuses of a card that needs you, in the order of the rows of the tile Needs you. */
export const NEEDS = ["Asking", "Approve?", "Stuck", "See PR", "No PR"];

/** The card as it shows. One whose answer or resume is on its way is as good as running, though the panel has yet to read it so. `sent` is a map, with the text of each answer by its key, or null for a resume. */
export function shownAs(card, sent) {
  if (!isSent(card, sent)) return card;
  const resumed = !card.asks && sent.get(card.resume.key) === null;
  const text = resumed ? "hive resume is on its way" : "your answer is on its way";
  return { ...card, status: "Working", text, asks: null, resume: null, answer: null, take: null, noTake: null, stop: null, follow: null };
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

/**
 * Whether the card can be followed now, and why its tab couldn't be opened or gone
 * to, or null. `follows` is a map of the last press of Follow on each card, by the
 * card's folder: empty while that is under way, and then when it `ended`, and
 * `why` if it failed. As with Stop, that counts until the card's next step begins.
 */
export function followOf({ follow, ...card }, follows) {
  return pressOf(Boolean(follow), card, follows); // Just after an update of the panel, a card can still have no `follow`.
}

/** The same for Go to tab, on a card whose step you have, by the presses of that in `goes`. A failure counts until you take the card over anew. */
export function goToOf({ yours, ...card }, goes) {
  return pressOf(Boolean(yours), card, goes); // It can have no `yours` then either.
}

/** Whether a button that goes to a tab of the card can be pressed now, which a card that doesn't have it, as `has` says, never can, and why its last press failed, or null. `presses` is as followOf takes it. */
function pressOf(has, { folder, since }, presses) {
  const press = has ? presses.get(folder) : undefined;
  if (press === undefined) return { can: has, why: null };
  if (press.ended === undefined) return { can: false, why: null };
  return { can: true, why: press.ended < since ? null : press.why };
}

/** How long a press of Take over counts as under way, since one that Herdr was closed during never ends. */
const TAKE_MS = 30_000;

/**
 * Whether the step of the stuck card can be taken over now, and why its tab couldn't
 * be opened or gone to, or null. `takes` has the last press of Take over on each card,
 * by the card's folder: when it was made, as `at`, and once it has failed, when it
 * `ended`, and `why`. One that worked isn't kept. As with Follow, a failure counts
 * until the card's next step begins.
 */
export function takeOf({ take, folder, since }, takes, now = Date.now()) {
  const press = take ? takes[folder] : undefined; // Just after an update of the panel, a card can still have no `take`.
  if (press === undefined) return { can: Boolean(take), why: null };
  if (press.ended === undefined) return { can: now - press.at >= TAKE_MS, why: null };
  return { can: true, why: press.ended < since ? null : press.why };
}

/** Whether `card` can be resumed, which is when hive resume goes on with it and nothing is on its way. */
export function mayResume(card, sent) {
  return Boolean(card.resume) && !isSent(card, sent);
}

/** Whether the stuck `card` can be told `text`, which is what to do differently. */
export function mayTell(card, sent, text) {
  return Boolean(card.answer) && !isSent(card, sent) && text.trim() !== "";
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

/** Why it can't be told what became of the card in `folder`, by the `cards` and the `closed` that cards.ts gives, or null when it can. One whose worktree is there but can't be opened is in `closed`, and not among the cards. One whose run or factory hive can't read is Stuck, with nothing that gets it going. One that is through its steps, and whose worktree is on no branch, is so too, but that one was read. */
export function whyUnread({ cards, closed }, folder) {
  if (closed?.includes(folder)) return "hive can't open the card's worktree.";
  const card = cards.find((one) => one.folder === folder);
  if (card?.status !== "Stuck" || card.resume || card.answer) return null;
  return card.steps.length > 0 && card.at >= card.steps.length ? null : card.text;
}

/** Whether the read `at`, which hasn't a card, had its repo's cards and could open its worktree if that were there. The card is given by its `folder`, the main folder of its repo, as `repo`, and the `name` that it had for that in a space with several repos, or null in one with one. In the same Herdr space, the cards can be those of another repo, or none, when hive can't use the space. */
export function hasReadOf({ repo, repos, unread, closed }, { folder, repo: its, name }) {
  if (closed?.includes(folder)) return false;
  if (repo) return repo === its;
  // By its main folder when the card had no name for it, since the space had one repo then.
  const now = repos?.find((one) => (name === null ? one.folder === its : one.name === name));
  return now !== undefined && !unread?.some((one) => one.name === now.name);
}

/** Whether what the panel `read` shows that hive has gone on with `card` since something was sent to it, by the key of its part `of`: asks, resume or answer. A read that failed shows nothing, since its cards are from before, and nor does one with no cards yet, or one that couldn't open the card's worktree or read its run. A card that isn't among those read counts as gone, so the caller has to know that it would be there. */
export function hasGoneOn({ cards, closed, problem }, card, of) {
  if (problem || cards === undefined || whyUnread({ cards, closed }, card.folder) !== null) return false;
  return (of === "asks" ? whyNot({ cards }, card) : whyNotResumed({ cards }, card, of)) !== null;
}
