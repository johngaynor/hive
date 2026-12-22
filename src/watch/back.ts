// What the watch does of an open pull request that something is wrong with: it
// sends the card back to the last step that could push for a conflict or a failed check, or
// first has GitHub update its branch when a check failed and that is behind,
// and has it update the branch too when its checks passed and GitHub holds it
// back only for being behind, while auto-merge is on. A card whose failed check
// was put in issues waits for those first. A review that asks for changes, by
// the account that gh is signed in as, sends the card back too, once for each.

import { askOnIssue, endsOf } from "../card/card.ts";
import { isBehind, reviewComments, signedInAs, turnOffAutoMerge, updateBranch } from "../git/pulls.ts";
import type { Pull, Review, ReviewComment } from "../git/pulls.ts";
import { noteDid } from "../card/log.ts";
import { MOST_TIMES, QUESTION, fixedAt, issuesShown, sentBackTo, sentFor } from "../card/position.ts";
import { factoryFor } from "../card/run-factory.ts";
import { savedAt, saveRun } from "../card/run-file.ts";
import type { Note, Run, Updated } from "../card/run-types.ts";
import type { IssueName } from "../trackers/tracker.ts";
import type { Status, Watch } from "./types.ts";
import { carryOn } from "./carry.ts";
import { CHECKS_START, MINUTE, changeRun, firstLine, isStopped, issueOf, nameOf, numberOf, orFree, running, standsOf, stopOf, takeRun } from "./common.ts";
import { wrongWith } from "../git/worktree.ts";
import type { Worktree } from "../git/worktree.ts";

export { REVIEW_OPEN, noteUpdated, problemOf, sayUpdated, seeToReview, seeToUpdate, seeToWait, sendBack, settle, triedTooOften };

/**
 * How a card stands that waits for `issues`, the ones that the cards of its
 * last step were put in, and leaves its pull request alone meanwhile. Once they
 * are all closed as done, it notes that on the hand-off, and gives null, since
 * the pull request is then to be seen to like any other. As soon as one is closed
 * with nothing merged, it notes that, with a line at the hand-off's start that
 * says so, and asks the human on the card's issue, as at any question. When they
 * can't be read, it keeps waiting, and says why once, until that changes.
 */
async function seeToWait(watch: Watch, card: Worktree, run: Run, pull: Pull, issues: IssueName[], stop?: AbortSignal): Promise<Status | null> {
  const { inHand } = standsOf(card);
  const names = (some: IssueName[]) => some.map(({ name }) => name).join(" and ");
  const are = (some: IssueName[]) => (some.length === 1 ? "is" : "are");
  const waiting = (open: IssueName[], but = "") => inHand(`waits for ${issuesShown(open)}, before its failed check on ${pull.url} is seen to${but}`);
  let ends: Awaited<ReturnType<typeof endsOf>>;
  try {
    ends = await endsOf(issues);
    watch.waitsSaid.delete(card.folder);
  } catch (error) {
    if (stop !== undefined && (await isStopped(stop))) return waiting(issues); // That may be all that was wrong.
    const why = wrongWith(error);
    if (watch.waitsSaid.get(card.folder) !== why) {
      watch.waitsSaid.set(card.folder, why);
      watch.on.chained?.(`hive couldn't tell whether ${names(issues)} ${are(issues)} closed, which ${nameOf(card)} waits for, so it waits on, and hive tries again on the next pass:\n${why}`);
      noteDid(watch.repo, { name: issueOf(run), text: `Couldn't tell whether ${names(issues)} ${are(issues)} closed, which it waits for: ${firstLine(why)}` });
    }
    return waiting(issues, `, but hive can't tell whether ${issues.length === 1 ? "it is" : "they are"} closed: ${firstLine(why)}`);
  }
  const [open, dropped] = [issues.filter((_, i) => ends[i] === "open"), issues.filter((_, i) => ends[i] === "dropped")];
  const closed = issues.filter((_, i) => ends[i] !== "open");
  const last = run.handoffs.at(-1)!;
  if (dropped.length === 0) {
    if (open.length > 0) return waiting(open);
    changeRun(card, run, () => (last.waited = { closed, fixed: true }));
    return last.waited === undefined ? waiting(issues) : null; // Another hive has the card, or ran it meanwhile.
  }

  const were = `${dropped.length === 1 ? "was" : "were"} closed with nothing merged`;
  const line = `${issuesShown(dropped)} ${were}, which this card waited for, so hive asks you now. See whether the failed check on ${pull.url} still fails.`;
  changeRun(card, run, () => {
    last.waited = { closed };
    last.text = `${line}\n\n${last.text}`;
  });
  if (last.waited === undefined) return waiting(issues); // As above.
  const asked = structuredClone(run);
  const lines = await askOnIssue(asked, QUESTION);
  changeRun(card, run, () => Object.assign(run, asked));
  watch.on.chained?.(`${nameOf(card)} asks you, since ${names(dropped)} ${were}, which it waited for.`);
  for (const said of lines) watch.on.chained?.(said);
  noteDid(watch.repo, { name: issueOf(run), text: `Asks you, since ${names(dropped)} ${were}, which it waited for` });
  return stopOf(watch, card, run).waits!;
}

const FAILED_CHECK = "has a failed check";

/** What a card that the human's review sent back is listed for, after "as its pull request". */
const REVIEWED = "has your review asking for changes";
/** Why the watch merges nothing, and has GitHub merge nothing, while such a review is open. */
const REVIEW_OPEN = "your review asks for changes on it";
/** The states of a review that neither ask for changes nor take back one that did. */
const ONLY_SAYS = ["COMMENTED", "PENDING"];

/**
 * Sees to the reviews of the open pull request of a card at its end. The newest
 * review that isn't only a comment, by the account that gh is signed in as, is
 * open when it asks for changes. One that no hand-off has a note of sends the
 * card back to its last step, with its text and the comments on its lines, once
 * auto-merge is off, as only the owner of hive's keys may tell an agent what to
 * do. A review by anyone else that asks for changes sends nothing back, and that
 * is said once for each. When GitHub can't say what is needed, it says why once,
 * until that changes, sends nothing back and merges nothing, and the next pass
 * asks again. Gives back how the card stands when it was sent back or couldn't
 * be, and else whether a review of the human's that asks for changes is open,
 * which holds back any merge.
 */
async function seeToReview(watch: Watch, card: Worktree, run: Run, pull: Pull, stop?: AbortSignal): Promise<{ stands?: Status; open: boolean }> {
  if (!pull.reviews.some(({ state }) => state === "CHANGES_REQUESTED")) return { open: false };
  const { inHand, needsYou } = standsOf(card);
  let review: Review | undefined;
  let comments: ReviewComment[] = [];
  let login: string;
  try {
    login = watch.login ??= await signedInAs(card);
    review = pull.reviews.findLast(({ by, state }) => by === login && !ONLY_SAYS.includes(state));
    if (review?.state !== "CHANGES_REQUESTED") review = undefined;
    else if (wasSentFor(run, review)) return { open: true };
    else comments = await reviewComments(card, review.id);
    watch.reviewReadSaid.delete(card.folder);
  } catch (error) {
    const why = wrongWith(error);
    const stands = needsYou(`its pull request has a review that asks for changes, but hive couldn't read it, so it sends nothing back and merges nothing until it can: ${firstLine(why)}, ${pull.url}`);
    if (stop !== undefined && (await isStopped(stop))) return { stands, open: true }; // That may be all that was wrong.
    if (watch.reviewReadSaid.get(card.folder) !== why) {
      watch.reviewReadSaid.set(card.folder, why);
      watch.on.chained?.(`hive couldn't read the review that asks for changes on ${pull.url}, so it doesn't send ${nameOf(card)} back for it yet, and tries again on the next pass:\n${why}`);
      noteDid(watch.repo, { name: issueOf(run), text: `The review on ${numberOf(pull)} couldn't be read: ${firstLine(why)}`, pull: numberOf(pull) });
    }
    return { stands, open: true };
  }

  for (const { id, by } of pull.reviews.filter(({ by, state }) => state === "CHANGES_REQUESTED" && by !== login)) {
    if (watch.reviewsSaid.has(id)) continue;
    watch.reviewsSaid.add(id);
    watch.on.chained?.(`hive doesn't send ${nameOf(card)} back for the review by ${by} that asks for changes on ${pull.url}, since only a review by ${login}, whom gh is signed in as, sends a card back, as its text would be told to an agent. Ask for those changes in a review of your own to have the card make them.`);
    noteDid(watch.repo, { name: issueOf(run), text: `Not sent back for the review by ${by} on ${numberOf(pull)}, since only your own counts`, pull: numberOf(pull) });
  }
  if (review === undefined) return { open: false };

  try {
    // First, or GitHub could merge what the step pushes before the review is seen to.
    if (pull.autoMerge) await turnOffAutoMerge(card, pull);
  } catch (error) {
    return { stands: needsYou(`your review asks for changes on ${pull.url}, and the card isn't sent back, since ${wrongWith(error)}`), open: true };
  }
  const note: Note = { problem: REVIEWED, commit: pull.commit, text: reviewText(pull, review, comments), review: review.id };
  return { stands: inHand(sendBack(watch, card, run, stop, { note, pull, also: "" })), open: true };
}

/** Whether the card was sent back for `review` before. */
function wasSentFor({ handoffs }: Run, review: Review): boolean {
  return handoffs.some(({ note }) => note?.review === review.id);
}

/** What the step's agent is told of the human's review: its text, then each comment on a line of a file. */
function reviewText({ url, commit }: Pull, { body }: Review, comments: ReviewComment[]): string {
  const where = ({ path, line }: ReviewComment) => `On \`${path}\`${line === null ? "" : ` line ${line}`}`;
  return [
    `The review of the pull request ${url} asks for changes, at its newest commit, ${commit}.`,
    ...(body.trim() === "" ? [] : [body.trim()]),
    ...comments.map((comment) => `${where(comment)}: ${comment.body.trim()}`),
  ].join("\n\n");
}

/** Whether the watch has sent the card back as often as it may since a human last answered or reviewed the pull request, or since a try last put things right. */
function triedTooOften({ handoffs }: Run): boolean {
  const last = handoffs.findLastIndex(({ answers, settled, note }) => answers.length > 0 || settled || note?.review !== undefined);
  // A hand-off's note comes after its answers and after it settled anything, so it counts.
  return handoffs.slice(Math.max(last, 0)).filter(({ note }) => note !== undefined).length >= MOST_TIMES;
}

/**
 * Marks the last step as settled once GitHub says that what the card was sent
 * back for is put right. A pull request that stays open for long may conflict
 * any number of times, and only a card that gets nowhere should stop.
 */
function settle(card: Worktree, run: Run, { conflicts, checks }: Pull): void {
  const note = sentFor(run);
  const last = run.handoffs.at(-1)!;
  const putRight = note?.problem === FAILED_CHECK ? checks === "passed" : !conflicts;
  // A review counts as the human's word already, as triedTooOften has it.
  if (note === undefined || note.review !== undefined || last.settled || !putRight) return;
  changeRun(card, run, () => (last.settled = true));
}

/**
 * Has GitHub bring the branch of a pull request with a failed check up to date
 * when it is behind its base, since the fix may have merged there. It does so
 * once for each commit, and not for the commit that came of it, and once more
 * when the fix that the card waited for has merged since. Gives back how the card
 * stands while that is under way. With no `stands`, the card is to go
 * back, and `why` is what kept the branch from being updated, if anything did.
 * Auto-merge stays as it is, which is off unless the default branch requires a
 * check and the pull request isn't the human's to merge: the card's own changes
 * are the same after it. Where none is required, the update saves the run, so
 * the watch merges the pull request no sooner than 3 minutes after it.
 *
 * With `behind`, it is for a pull request whose checks passed, and that GitHub
 * holds back only since it is behind its base, while auto-merge is on. Then it
 * is updated once for each commit, also for one that came of an update, since
 * the base may have moved on again since, and GitHub's word stands for whether it
 * is behind. A `why` then keeps the card waiting for the human, not sent back.
 */
async function seeToUpdate(watch: Watch, card: Worktree, run: Run, pull: Pull, stop?: AbortSignal, behind = false): Promise<{ stands?: string; why?: string }> {
  const { url, base, commit, failed } = pull;
  const waits = () => ({ stands: `waits for the new checks on ${url}${sayUpdated(run, pull)}` });
  const before = updatedOf(run);
  if (!behind && before?.became === commit) return {};
  if (before?.commit === commit) {
    if (before.why !== undefined) return { why: before.why };
    if (Date.now() - savedAt(card.folder).getTime() < CHECKS_START) return waits();
    const why = `its branch got no new commit in the ${CHECKS_START / MINUTE} minutes after the watch asked GitHub to update it with ${base}`;
    changeRun(card, run, () => (before.why = why));
    return { why };
  }

  const halted = async () => stop !== undefined && (await isStopped(stop)); // That ends a gh too, and the next watch sees to the card.
  if (!behind) {
    try {
      if (!(await isBehind(card, pull))) return {};
    } catch (error) {
      return (await halted()) ? { stands: `its pull request ${FAILED_CHECK}, ${url}` } : { why: wrongWith(error) };
    }
  }
  const free = takeRun(card, run);
  if (typeof free === "string") return { stands: free };
  try {
    const update: Updated = { commit, failed, after: run.handoffs.length, ...(behind ? { behind: true as const } : {}) };
    run.updated = update;
    saveRun(run);
    try {
      await updateBranch(card, pull);
    } catch (error) {
      if (await halted()) return waits(); // GitHub may have done it all the same.
      update.why = wrongWith(error);
      saveRun(run);
      return { why: update.why };
    }
    const since = behind ? sinceBehind(base) : `since a check failed on it: ${failed.join(", ")}`;
    noteDid(watch.repo, { name: issueOf(run), text: `Updated ${numberOf(pull)} with ${base}, ${since}`, pull: numberOf(pull) });
    return waits();
  } finally {
    free();
  }
}

/** The last update of the pull request's branch, unless a fix that the card waited for has merged since. Nothing is updated during that wait, so the number of hand-offs tells. */
function updatedOf(run: Run): Updated | undefined {
  return run.updated !== undefined && run.updated.after > fixedAt(run) ? run.updated : undefined;
}

/** Notes which commit came of the last update of the pull request's branch, once GitHub shows it. */
function noteUpdated(card: Worktree, run: Run, { commit }: Pull): void {
  const { updated } = run;
  if (updated === undefined || updated.commit === commit || updated.became !== undefined || updated.why !== undefined || updated.after !== run.handoffs.length) return;
  changeRun(card, run, () => (updated.became = commit));
}

/** What to add to how a card stands while its pull request waits for an update by the watch, or for the checks on what came of it, or an empty text. */
function sayUpdated(run: Run, { base, commit, checks }: Pull): string {
  const updated = updatedOf(run);
  if (updated === undefined || updated.why !== undefined || (commit !== updated.commit && commit !== updated.became)) return "";
  // Checks that passed on the commit that was updated are why it was, when it was behind.
  if (checks === "passed" && (commit !== updated.commit || updated.behind !== true)) return "";
  return ` (the watch updated its branch with ${base}, ${updated.behind === true ? sinceBehind(base) : `since a check failed: ${updated.failed.join(", ")}`})`;
}

/** Why the watch updated a branch that GitHub held back only for being behind `base`. */
function sinceBehind(base: string): string {
  return `since GitHub merges nothing into ${base} that is behind it`;
}

/** What is wrong with an open pull request that its card's agent may put right. A conflict comes first, since GitHub runs no new checks until it is settled. */
function problemOf({ url, base, commit, conflicts, checks, failed }: Pull): Note | null {
  const at = `its newest commit, ${commit}`;
  if (conflicts) {
    return { problem: `conflicts with ${base}`, commit, text: `The pull request ${url} conflicts with ${base}, at ${at}.` };
  }
  if (checks === "failed") {
    return { problem: FAILED_CHECK, commit, text: `A check failed on the pull request ${url}, at ${at}: ${failed.join(", ")}.` };
  }
  return null;
}

/** Runs the card on, with the note of `back` on its last hand-off when there is a new one, which is on that pull request. A note sends it back to the last step that could push a fix, as sentBackTo says. `also` is what to add to why. Gives back how the card stands then, and doesn't wait for it. */
function sendBack(watch: Watch, card: Worktree, run: Run, stop?: AbortSignal, back?: { note: Note; pull: Pull; also: string }): string {
  const free = takeRun(card, run);
  if (typeof free === "string") return free;
  if (back !== undefined) {
    orFree(free, () => {
      run.handoffs.at(-1)!.note = back.note;
      saveRun(run);
      noteDid(watch.repo, { name: issueOf(run), text: `Sent back to ${sentBackTo(factoryFor(run), run)}, since ${whyBack(back.pull, back.note)}${back.also}`, pull: numberOf(back.pull) });
    });
  }
  carryOn(watch, run, free, stop);
  return `${running(card)}${back?.also ?? ""}`;
}

/** What an open pull request that problemOf finds something wrong with, or that the human's review asks changes of, is sent back for, in a few words. */
function whyBack(pull: Pull, note: Note): string {
  if (note.review !== undefined) return `your review on ${numberOf(pull)} asks for changes`;
  return pull.conflicts ? `${numberOf(pull)} conflicts with ${pull.base}` : `a check failed on ${numberOf(pull)}: ${pull.failed.join(", ")}`;
}
