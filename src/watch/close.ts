// What the watch closes once a card has merged. It closes the card's issue, and
// each issue above that when the one below was its last open part, has what
// they blocked started, and clears the merged card away. It also starts what
// cards blocked that a watch of an older hive cleared away while it waited to
// start again. About once an hour it archives the issues of the team that the
// repo's hive.yaml names that were completed, or that were canceled or marked as
// a duplicate more than a day ago. With `archive-done: false` there, a completed
// one waits for a day too.

import { hasCard } from "../card/breakdown.ts";
import { closeIssue, closedBefore } from "../card/card.ts";
import type { Closed } from "../card/card.ts";
import type { Closing } from "../card/run-types.ts";
import { sourceOf } from "../card/source.ts";
import type { Pull } from "../git/pulls.ts";
import { dropKeptDesign, dropOwnDesign } from "../repo/design.ts";
import { noteDid } from "../card/log.ts";
import { lockRun, readRun, saveRun } from "../card/run-file.ts";
import type { IssueName } from "../trackers/tracker.ts";
import type { Status, Watch } from "./types.ts";
import { MINUTE, firstLine, isStopped, issueOf, nameOf, numberOf, placeOf } from "./common.ts";
import type { Asks } from "./common.ts";
import { mergedIn } from "./file.ts";
import { asMerged, asParent, startNext } from "./starts.ts";
import type { Part } from "./starts.ts";
import { removeWorktree, wrongWith } from "../git/worktree.ts";
import type { Worktree } from "../git/worktree.ts";

export { archiveClosed, clearAway, startLeft };

/** Starts what the cards blocked that a watch of an older hive cleared away while it waited to start again, and what the issues above them did. Gives back those that something went wrong with, which stay for the next pass. */
async function startLeft(watch: Watch, stop?: AbortSignal): Promise<Status[]> {
  const wrong: Status[] = [];
  for (const { name, read, drop } of mergedIn(watch.repo)) {
    try {
      const merged = read();
      const closed = closedBefore(merged.card, merged.parents);
      if (closed !== null) {
        const parents = closed.parents.filter(({ closing }) => isNewlyFound(watch, closing));
        if (!(await startNext(watch, merged, closed.issue, parents, stop))) break;
      }
      drop();
    } catch (error) {
      wrong.push({ card: name, folder: watch.repo, text: wrongWith(error), needsYou: true, resume: false, answer: false });
    }
  }
  return wrong;
}

/**
 * Closes the issue of a card that has merged, and each one above it that has no
 * other open part, starts those that any of them blocked, and removes the card's
 * worktree and its branch, or gives back why those are kept, with what became of
 * the issue. The worktree goes last, since a card whose worktree is gone isn't
 * looked at again.
 */
async function clearAway(watch: Watch, card: Worktree, pull: Pull, stop?: AbortSignal): Promise<string | null> {
  const free = lockRun(card.folder);
  if (free === null) return "a hive is at work in it";
  try {
    const run = readRun(card.folder)!;
    const closed = run.closing === undefined ? await closeIssue(run.card) : null;
    // Before anything is started, since an issue that several of them blocked is free only then. Also, the card is kept when the watch is stopped here, and the next one would see to all of that again.
    const above: Above | "stopped" = closed === null ? { parents: [] } : await seeToParents(watch, closed, stop);
    if (above === "stopped") return "the watch was stopped";
    const { parents, failed } = above;
    if (closed !== null && !(await startNext(watch, run, closed, parents, stop))) return "the watch was stopped";
    const closing = run.closing ?? closed?.closing ?? null;
    // Only now, since a card that was kept until here has what is above it tried again by the next look.
    if (failed !== undefined) tellParent(watch, failed.closing, failed.part);
    const kept = removeWorktree(card, pull.commit);
    if (kept === null) {
      const issue = sourceOf(run.card);
      if (issue !== null) dropOwnDesign(watch.repo, issue.name); // Its worktree is gone, so no step copies its design again.
      const told = run.closing?.closed === null; // By how the card stood until now.
      watch.on.merged?.(nameOf(card), pull, told ? null : closing);
      noteDid(watch.repo, { name: issueOf(run), text: `Merged, ${numberOf(pull)}. Its worktree and branch are gone.`, pull: numberOf(pull) });
      return null;
    }
    if (closing === null) return kept;
    if (run.closing === undefined) saveRun({ ...run, closing });
    if (closing.closed === null) return `${kept}. ${leftOpen(closing)}`;
    return closing.closed === "now" ? `${kept}. ${closing.name} is closed` : kept;
  } finally {
    free();
  }
}

/** What became of the issues above a merged card's: those that are closed, the lowest first, without any that this pass had found closed already, and the one that couldn't be read or closed, with the part of it that was closed. */
interface Above {
  parents: Closed[];
  failed?: { closing: Closing; part: Part };
}

/**
 * Does what closeParents says once that is done for each card that came before,
 * and only then lets the next one go.
 */
function seeToParents(watch: Watch, issue: Closed, stop?: AbortSignal): Promise<Above | "stopped"> {
  const seen = watch.parents.then(() => closeParents(watch, issue, stop));
  watch.parents = seen.catch(() => {}); // What goes wrong is for this card alone.
  return seen;
}

/**
 * Closes the parent of a merged card's issue when no other part of it is open,
 * then that one's own parent, and so on upwards, until one has to stay open or
 * can't be read or closed. Says at once that one was closed, since the next look
 * finds it closed, and goes on past one that is closed already, which a watch
 * that was stopped partway may have left. Each that it finds closed loses the
 * design that was kept for its sub-issues. The rest is for the caller: to start
 * what they blocked, and to say which couldn't be closed. When the watch was
 * stopped meanwhile, that may be all that was wrong, so the next one does this
 * again.
 */
async function closeParents(watch: Watch, issue: Closed, stop?: AbortSignal): Promise<Above | "stopped"> {
  const parents: Closed[] = [];
  for (let below = issue; below.closeParent !== undefined; ) {
    const part = below === issue ? asMerged(below) : asParent(below);
    const parent = await below.closeParent();
    if (parent?.closing.closed === "now") tellParent(watch, parent.closing, part);
    else if (stop !== undefined && (await isStopped(stop))) return "stopped";
    if (parent === null) break;
    if (parent.closing.closed === null) return { parents, failed: { closing: parent.closing, part } };
    dropKeptDesign(watch.repo, parent.closing.name); // No sub-issue of it is left to start.
    if (parent.closing.closed === "now" || isNewlyFound(watch, parent.closing)) parents.push(parent);
    below = parent;
  }
  return { parents };
}

/** Whether this pass hadn't found the parent closed yet, which it has from now on. */
function isNewlyFound({ foundParents }: Watch, { link }: Closing): boolean {
  if ((foundParents.get(link) ?? null) !== null) return false;
  foundParents.set(link, "before");
  return true;
}

/** Says that the issue that `part` is a part of was closed, or that it couldn't be, unless this pass has said that, or found it closed, already. One that couldn't be closed for one part, and then was for another, is said again. */
function tellParent(watch: Watch, { name, link, closed, why = "" }: Closing, part: Part): void {
  if (closed === null && watch.foundParents.has(link)) return;
  watch.foundParents.set(link, closed);
  const [line, text] =
    closed === null
      ? [
          `hive couldn't read or close ${name}, which ${part.name} is a part of. Close it yourself once all its sub-issues are closed: ${link}\n${why}\nhive started nothing that ${name} blocks. Once it is closed, start that with hive run.`,
          `Couldn't be read or closed after ${part.name}, a part of it, ${part.after}, so nothing that it blocks was started: ${firstLine(why)}`,
        ]
      : [`${name} is closed, since its last open sub-issue, ${part.name}, ${part.since}: ${link}`, `Closed, since its last open sub-issue, ${part.name}, ${part.since}`];
  watch.on.parent?.(line);
  noteDid(watch.repo, { name, text });
}

/** Says that an issue couldn't be closed, and why. */
export function leftOpen({ name, link, why }: Closing): string {
  return `hive couldn't close ${name}, so close it yourself: ${link}\n${why}\nhive started nothing that ${name} blocks. Once it is closed, start that with hive run.`;
}

/** How long after it tried to archive the closed issues the watch does so again. */
const ARCHIVE_EVERY = 60 * MINUTE;
/** How many issues in a row can't be archived before the watch leaves the rest to its next try, since each can take long to fail when the tracker can't be reached. */
const MOST_REFUSED = 3;

/**
 * Archives the issues that were completed, however recently, or that were
 * canceled or marked as a duplicate more than a day ago, in the place that the
 * repo's hive.yaml names in `issues`, when its tracker archives any, on the first
 * pass and then once an hour. With `archive-done: false` in that file, a
 * completed one waits for a day too. One whose card has a worktree in the repo is
 * left for later, since the card may go on and change its issue. What goes wrong
 * is said once, until that changes or a try goes well, and doesn't keep the other
 * issues from it. Nothing is said when the watch was stopped meanwhile, which may
 * be all that was wrong. It never fails.
 */
async function archiveClosed(watch: Watch, asks: () => Asks, stop?: AbortSignal): Promise<void> {
  const isEnding = () => watch.ending || stop?.aborted === true;
  if (isEnding() || (watch.archiveTried !== null && Date.now() - watch.archiveTried < ARCHIVE_EVERY)) return;
  const named = placeOf(watch, asks, "toArchive");
  if (named === null) return;
  const { place, tracker, archiveDone } = named;
  watch.archiveTried = Date.now();

  const halted = async () => watch.ending || (stop !== undefined && (await isStopped(stop)));
  const complain = (why: string, line: string, did: string) => {
    if (watch.archiveSaid === why) return;
    watch.archiveSaid = why;
    watch.on.chained?.(`hive couldn't ${line}, and tries again in an hour:\n${why}`);
    noteDid(watch.repo, { name: place, text: `${did}: ${firstLine(why)}` });
  };
  let closed: IssueName[];
  try {
    closed = await tracker.toArchive!(place, archiveDone);
  } catch (error) {
    if (!(await halted())) complain(wrongWith(error), `read the closed issues of the team ${place}, so it archived none of them`, "Its closed issues couldn't be read, so none was archived");
    return;
  }

  let archived = 0;
  let refused = 0; // In a row.
  let wrong: string | null = null;
  for (const issue of closed) {
    if (isEnding() || refused === MOST_REFUSED) break;
    try {
      if (hasCard(watch.repo, issue.name)) continue;
      await tracker.archive!(issue);
      archived++;
      refused = 0;
    } catch (error) {
      if (await halted()) break;
      wrong ??= wrongWith(error);
      refused++;
    }
  }
  if (archived > 0) noteDid(watch.repo, { name: place, text: `Archived ${archived} closed issue${archived === 1 ? "" : "s"}` });
  if (wrong !== null) complain(wrong, `archive every closed issue of the team ${place}`, "Not every closed issue could be archived");
  else if (!isEnding()) watch.archiveSaid = null;
}
