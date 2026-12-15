// Watches every card of a repo at once. On each pass it reads where each card
// has got to and what GitHub says of its pull request, sends a card back to
// its last step when something went wrong there, closes the issue of what has
// merged and clears that away, and says how each card stands. It also keeps the
// default branch in the repo's main folder up to date, and says when another
// machine can't run the tests. It merges no pull request itself, but has GitHub
// do it once the checks pass, when the repo's hive.yaml asks for that and the
// pull request leaves alone what only a human may change. It runs no card that
// the human has stopped until they go on with it.
//
// How far it got is kept with each card's run, so it can be stopped at any
// time, and the next one goes on from there. That is also how it goes on when a
// merge changes hive's own code: it ends, and starts again with the new code,
// since the old may not be able to read what has come in. It also notes what it
// did in a file for the Dashboard in Herdr to list. Nothing here goes by that.

import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { closeIssue, headOf } from "./card.ts";
import type { Closing } from "./card.ts";
import { readAutomerge } from "./commands.ts";
import { END, readFactory } from "./factory.ts";
import type { Factory } from "./factory.ts";
import { readPull, turnOffAutoMerge, turnOnAutoMerge } from "./github.ts";
import type { Pull } from "./github.ts";
import { noteDid } from "./log.ts";
import { filesChanged, latestOf } from "./origin.ts";
import type { Latest } from "./origin.ts";
import { progressOf } from "./progress.ts";
import { MOST_TIMES, isFinished, position, ranTooOften, runCard, sentFor } from "./run.ts";
import type { Handoff, Note } from "./step.ts";
import { checkoutOf, git, holdOf, isLocked, lockRun, readLook, readRun, savedAt, saveLook, saveRun, saveSeen, readTests } from "./store.ts";
import type { Need, Run, Seen } from "./store.ts";
import { askMachines } from "./tests.ts";
import type { Machine } from "./tests.ts";
import { cutOffStart, isWorktree, offBranch, pullDefaultBranch, removeWorktree, worktreesOf, wrongWith } from "./worktree.ts";
import type { OffBranch, Worktree } from "./worktree.ts";

/** How a card stands, or the repo's main folder when its default branch can't be kept up to date, or a machine that can't run the tests. */
export interface Status {
  /** The card's name, or the repo's, or the machine's. */
  card: string;
  folder: string;
  text: string;
  /** Whether it waits for the human. Otherwise hive or GitHub is at work on it. */
  needsYou: boolean;
  /** Whether `hive resume` in its folder is how to go on. */
  resume: boolean;
  /** Whether `hive answer` there can say what its step is to do differently. */
  answer: boolean;
  /** The commands that clear it away, when its start was cut off. */
  clear?: string[];
}

export interface Watch {
  /** The repo's main folder. */
  repo: string;
  /** The hive that runs the watch, and the commit its code is from, or null when that isn't in the repo's main folder, so that no merge there changes it. */
  code: { folder: string; commit: string } | null;
  /** The cards this watch has sent back to a step, by folder, until each stops again. */
  working: Map<string, Promise<void>>;
  /** The cards whose session ended with no answer, by folder, with why. They aren't tried again each minute. */
  stuck: Map<string, string>;
  on: {
    handoff?: (card: string, handoff: Handoff) => void;
    /** `closing` is what became of the card's issue, or null when it came from none, or when how the card stood has said already that the issue couldn't be closed. */
    merged?: (card: string, pull: Pull, closing: Closing | null) => void;
    /** The default branch in the repo's main folder has moved on to origin's latest. */
    updated?: (branch: string) => void;
    /** The watch's own code has changed, so it starts again once the sessions of `cards` have ended. */
    outOfDate?: (cards: string[]) => void;
  };
}

/** The folder that this hive is in. */
const HIVE = path.join(import.meta.dirname, "..");

/** `hive` is the folder of the hive that runs the watch. */
export function newWatch(checkout: string, on: Watch["on"] = {}, hive = HIVE): Watch {
  const { repo } = worktreesOf(checkout);
  const code = checkoutOf(hive) === repo ? { folder: hive, commit: git(hive, "rev-parse", "HEAD") } : null;
  return { repo, code, working: new Map(), stuck: new Map(), on };
}

/** What a hive loads once, as it starts. It reads the rest, such as a factory, each time that it needs it. */
const LOADED = ["src", "schemas"];

/** Whether the repo's main folder has moved to a commit with other code than the watch runs, whoever moved it. When git can't say, it hasn't: the next pass asks again. */
export function isOutOfDate({ code }: Watch): boolean {
  if (code === null) return false;
  try {
    return git(code.folder, "diff", "--name-only", code.commit, "HEAD", "--", ...LOADED) !== "";
  } catch {
    return false;
  }
}

const MINUTE = 60_000;
/** How long after a step GitHub may take to start the checks on what it pushed. Until then, having none means nothing. */
const CHECKS_START = 3 * MINUTE;

/**
 * Makes a pass each minute, and at once when a card it sent back stops, and
 * shows how the cards stand. It goes on until `stop`. However it ends, it
 * waits for its sessions first, so that the next watch runs none beside them.
 * It also ends when its own code has changed, and gives back whether the watch
 * is to start again for that.
 */
export async function keepWatch(watch: Watch, show: (cards: Status[]) => void, stop: AbortSignal): Promise<boolean> {
  const repo = path.basename(watch.repo);
  noteDid(watch.repo, { name: repo, text: "The watch started" });
  try {
    while (!stop.aborted && !isOutOfDate(watch)) {
      const stands = await pass(watch, stop);
      if (!stop.aborted) show(stands);
      if (isOutOfDate(watch)) break;
      await Promise.race([setTimeout(MINUTE, undefined, { signal: stop }), ...watch.working.values()]);
    }
    if (stop.aborted) return false;
    noteDid(watch.repo, { name: repo, text: "hive itself has changed, so the watch starts again" });
    watch.on.outOfDate?.([...watch.working.keys()].map((folder) => path.basename(folder)));
    await Promise.allSettled(watch.working.values());
    return !(await isStopped(stop)); // The stop may be what ended the sessions.
  } catch (error) {
    if (!(await isStopped(stop))) throw error;
    return false;
  } finally {
    await Promise.allSettled(watch.working.values());
    noteDid(watch.repo, { name: repo, text: "The watch stopped" });
  }
}

/** Whether the watch was told to stop. Ctrl-C reaches a git or an ssh that a pass is running too, and what goes wrong by that can come just before the stop is heard of here, so this waits a moment first. */
async function isStopped(stop: AbortSignal): Promise<boolean> {
  await setTimeout(100);
  return stop.aborted;
}

/**
 * Looks at every card once, does what each needs, and gives back how each
 * stands, with what else needs the human. When `stop` comes meanwhile, what it
 * found isn't saved for the panel, since the stop may be all that was wrong.
 */
export async function pass(watch: Watch, stop?: AbortSignal): Promise<Status[]> {
  const machines = askMachines(); // Asked meanwhile, since one that is off takes a while to find out about.
  let asks: Asks | undefined;
  const asksOnce = () => (asks ??= readAsks(watch.repo));
  const stands = await Promise.all(worktreesOf(watch.repo).worktrees.map((worktree) => look(watch, worktree, asksOnce)));
  // This comes after the cards, so that one cleared away just now is in what it brings in.
  const updated = await update(watch);
  const asked = await machines;
  const broken = asked.flatMap(({ machine, why }) => (why === null ? [] : [{ machine, why }]));
  const down = broken.map(({ machine, why }) => ({ card: machine, folder: watch.repo, text: `can't run the tests: ${why}`, needsYou: true, resume: false, answer: false }));
  if (stop === undefined || !(await isStopped(stop))) {
    noteMachines(watch, asked);
    tellPanel(watch, [
      ...(updated === null ? [] : [{ kind: "repo" as const, name: updated.card, text: updated.text }]),
      ...broken.map(({ machine, why }) => ({ kind: "machine" as const, name: machine, text: why })),
    ]);
  }
  return [...stands, updated, ...down].filter((status) => status !== null);
}

/** Notes each machine that can't run the tests now and could when a watch last looked, or the other way round. It goes by what tellPanel saved then, so it comes before that. */
function noteMachines({ repo }: Watch, asked: Machine[]): void {
  const before = new Set(readLook(repo)?.needs.flatMap(({ kind, name }) => (kind === "machine" ? [name] : [])));
  for (const { machine, why } of asked) {
    if (why !== null && !before.has(machine)) noteDid(repo, { name: machine, text: "Can't run the tests" });
    if (why === null && before.has(machine)) noteDid(repo, { name: machine, text: "Can run the tests again" });
  }
}

/** Saves that the watch has looked, and what needs the human that isn't a card, for the Herdr panel. The watch goes on without it when that fails, as on a full disk. */
function tellPanel({ repo }: Watch, needs: Need[]): void {
  try {
    saveLook(repo, needs);
  } catch {}
}

/** Keeps the default branch in the repo's main folder up to date, whoever merged what. Gives null when it is. */
async function update({ repo, on }: Watch): Promise<Status | null> {
  try {
    const branch = await pullDefaultBranch(repo);
    if (branch !== null) {
      on.updated?.(branch);
      noteDid(repo, { name: path.basename(repo), text: `Has the latest ${branch}` });
    }
    return null;
  } catch (error) {
    return { card: path.basename(repo), folder: repo, text: wrongWith(error), needsYou: true, resume: false, answer: false };
  }
}

/** Says how a card stands, in each of the four ways it can. A stuck one can be resumed, or told what to do differently. */
function standsOf(card: Worktree | OffBranch) {
  const stands = (needsYou: boolean, resume: boolean, answer: boolean) => (text: string): Status => ({ card: nameOf(card), folder: card.folder, text, needsYou, resume, answer });
  return { inHand: stands(false, false, false), needsYou: stands(true, false, false), needsResume: stands(true, true, false), stuck: stands(true, true, true) };
}

/**
 * Gives null for a worktree that holds no card, or whose card is cleared away.
 * Whatever goes wrong is told as how this card stands, so that the watch goes
 * on for the others. What it saw is saved for the Herdr panel.
 */
async function look(watch: Watch, card: Worktree | OffBranch, asks: () => Asks): Promise<Status | null> {
  const { inHand, needsYou } = standsOf(card);
  try {
    if (readRun(card.folder) === null) {
      const cut = cutOffStart(watch.repo, card);
      return cut && { ...needsYou(cut.text), clear: cut.clear };
    }
    if (isLocked(card.folder)) return inHand(running(card));
    const run = readRun(card.folder)!;
    if (card.branch === null) return leftOff(watch, card, run);
    const saw = (pull: Seen["pull"], status: Status, url: string | null): Status => {
      saveSeen(card.folder, { pull, text: status.text, needsYou: status.needsYou, handoffs: run.handoffs.length, url });
      return status;
    };

    let pull: Pull | null;
    try {
      pull = await readPull(card, run.started);
    } catch (error) {
      return saw(null, needsYou(wrongWith(error)), null);
    }
    if (pull?.state === "MERGED") {
      saw("merged", inHand("merged, and its worktree and branch are being removed"), pull.url);
      const kept = await clearAway(watch, card, pull);
      return kept === null ? null : saw("merged", needsYou(`merged, but its worktree is still there, since ${kept}`), pull.url);
    }
    return saw(pull === null ? "none" : pull.state === "CLOSED" ? "closed" : "open", await seeTo(watch, card, run, pull, asks), pull?.url ?? null);
  } catch (error) {
    return isWorktree(card.folder) ? needsYou(wrongWith(error)) : null; // A hive that broke the card down has removed it meanwhile, or a human has.
  }
}

/** How a card stands that is on no branch, by its run alone. The watch leaves such a card as it is, and doesn't ask for its pull request: what it did there could spoil a rebase that is stopped partway. */
function leftOff(watch: Watch, card: OffBranch, run: Run): Status {
  const { needsYou, stuck } = standsOf(card);
  const { waits, next, last, failed } = stopOf(card, run);
  const stopped = () => {
    const why = watch.stuck.get(card.folder);
    return stuck(why === undefined ? `stopped before ${next} was done` : `${next} stopped: ${why}`);
  };
  const stands = waits ?? (failed !== null ? stuck(failed) : last === undefined || next !== END ? stopped() : needsYou(`ended after ${last.step}`));
  return { ...stands, text: `${stands.text} (${offBranch(card.folder)})` };
}

/** Where a card that isn't running has stopped. `waits` is how it stands when it waits for the human whatever its pull request says, and `failed` is what its last step said when that failed. */
function stopOf(card: Worktree | OffBranch, run: Run) {
  const { needsResume, stuck } = standsOf(card);
  const { next, gate, slices } = position(readFactory(run.factory), run);
  const last = run.handoffs.at(-1);
  const waits = () => {
    if (holdOf(card.folder).isOn()) return next === END ? needsResume(`stopped by you after ${last!.step} was done`) : stuck(`stopped by you before ${next} was done`);
    if (gate !== undefined) return needsResume(last?.needsHuman ? `${last.step} asks you: ${firstLine(last.text)}` : `asks you: ${gate.prompt}`);
    if (slices !== undefined) return needsResume(isFinished(slices) ? "broken down, but its worktree is still there" : "its breakdown into sub-issues isn't finished");
    return ranTooOften(run, next) ? stuck(`stopped, since ${next} has run ${MOST_TIMES} times with no word from you in between`) : null;
  };
  const failed = last?.next === null && !last.needsHuman && last.note === undefined ? `${last.step} failed: ${firstLine(last.text)}` : null;
  return { waits: waits(), next, last, failed };
}

/** Does what a card that hasn't merged needs, and gives back how it stands. */
async function seeTo(watch: Watch, card: Worktree, run: Run, pull: Pull | null, asks: () => Asks): Promise<Status> {
  const { inHand, needsYou, stuck } = standsOf(card);
  const { waits, next, last, failed } = stopOf(card, run);
  if (waits !== null) return waits;
  if (last === undefined || (failed === null && next !== END)) {
    if (sentFor(run) === undefined) return stuck(`stopped before ${next} was done`);
    // The watch sent it back, so it sees it through, from wherever a watch that was stopped left it.
    const why = watch.stuck.get(card.folder);
    return why === undefined ? inHand(sendBack(watch, card, run)) : stuck(`${next} stopped: ${why}`);
  }
  if (pull === null) return failed === null ? needsYou(`ended after ${last.step}, with no pull request`) : stuck(failed);

  if (pull.state === "CLOSED") return needsYou(`its pull request was closed without merging, ${pull.url}`);
  if (pull.conflicts === null) return inHand(`waits for GitHub to say whether it conflicts with ${pull.base}, ${pull.url}`);
  settle(card, run, pull);
  const note = problemOf(pull);
  if (note !== null) {
    const before = run.handoffs.some(
      ({ note: earlier }, i) => earlier?.problem === note.problem && earlier.commit === note.commit && !run.handoffs.slice(i + 1).some(({ settled }) => settled),
    );
    if (before) return needsYou(`its pull request still ${note.problem}, ${pull.url}. ${failed ?? `${last.step} said: ${firstLine(last.text)}`}`);
    if (triedTooOften(run)) return needsYou(`its pull request ${note.problem}, ${pull.url}, and ${MOST_TIMES} tries haven't put it right`);
    try {
      // First, or GitHub could merge what the step pushes before its files are read.
      if (pull.autoMerge) await turnOffAutoMerge(card, pull);
    } catch (error) {
      return needsYou(`its pull request ${note.problem}, ${pull.url}, and the card isn't sent back, since ${wrongWith(error)}`);
    }
    return inHand(sendBack(watch, card, run, { note, pull }));
  }

  const auto = await seeToAutoMerge(watch, card, pull, failed, asks());
  if (auto.stays) return needsYou(`${auto.why}, ${pull.url}`);
  const starting = pull.checks === "none" && Date.now() - savedAt(card.folder).getTime() < CHECKS_START;
  const checking = starting || pull.checks === "running";
  if (auto.on) {
    if (checking || pull.held === null) return inHand(`GitHub merges it once its required checks pass, ${pull.url}`);
    return needsYou(`auto-merge is on, but GitHub says that the pull request is ${pull.held === "behind" ? `behind ${pull.base}` : "blocked, such as by a review that it needs"}, ${pull.url}`);
  }
  if (checking) return inHand(`waits for ${starting ? "checks to start" : "the checks"} on ${pull.url}`);
  const but = [pull.checks === "none" ? "no check has run on it" : "", failed ?? "", auto.why].filter((text) => text !== "").join(", and ");
  return needsYou(`ready to merge, ${pull.url}${but === "" ? "" : `, but ${but}`}`);
}

/** What the repo asks for on origin's default branch, with that branch's newest commit, or why that can't be told. */
type Asks = { automerge: boolean; latest: Latest; why: null } | { why: string };

function readAsks(repo: string): Asks {
  try {
    const latest = latestOf(repo);
    return { automerge: readAutomerge(repo, latest), latest, why: null };
  } catch (error) {
    return { why: wrongWith(error) };
  }
}

/** What says what the agents may do, or runs on GitHub. A change to these counts only once a human has merged it. One of the folders can also be a link, with no path under it. */
const PROTECTED = /^(hive\.yaml|\.claude|\.github\/workflows)(\/|$)/;

/**
 * Turns GitHub's auto-merge on for an open pull request with nothing wrong,
 * when the repo asks for it, or off when this one is the human's to merge.
 * Gives back whether it is on, or else why not, which is empty when the repo
 * doesn't ask for it or `failed` says why. `stays` is when it is on, shouldn't
 * be, and can't be turned off.
 */
async function seeToAutoMerge({ repo }: Watch, card: Worktree, pull: Pull, failed: string | null, asks: Asks): Promise<{ on: boolean; why: string; stays?: true }> {
  if (asks.why !== null) return { on: false, why: asks.why };
  if (!asks.automerge) return { on: false, why: "" };
  let why = "";
  try {
    why = whyYours(repo, pull, asks.latest);
    if (why === "" && failed === null) {
      if (!pull.autoMerge) await turnOnAutoMerge(card, pull);
      return { on: true, why: "" };
    }
  } catch (error) {
    why = wrongWith(error);
  }
  if (!pull.autoMerge) return { on: false, why };
  try {
    await turnOffAutoMerge(card, pull);
    return { on: false, why };
  } catch (error) {
    return { on: false, why: `${why || failed}, but ${wrongWith(error)}`, stays: true };
  }
}

/** Why a pull request is the human's to merge whatever the repo asks for, or an empty text when it isn't. */
function whyYours(repo: string, { base, commit }: Pull, latest: Latest): string {
  if (base !== latest.branch) return `it goes into ${base} and not ${latest.branch}, so it waits for you to merge it`;
  const file = filesChanged(repo, latest, commit).find((name) => PROTECTED.test(name));
  return file === undefined ? "" : `it changes ${file}, so it waits for you to merge it`;
}

const FAILED_CHECK = "has a failed check";

/** Whether the watch has sent the card back as often as it may since a human last answered, or since a try last put things right. */
function triedTooOften({ handoffs }: Run): boolean {
  const last = handoffs.findLastIndex(({ answers, settled }) => answers.length > 0 || settled);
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
  if (note === undefined || last.settled || !putRight) return;
  const free = lockRun(card.folder);
  if (free === null) return;
  try {
    if (!isDeepStrictEqual(readRun(card.folder), run)) return; // Another hive ran it meanwhile.
    last.settled = true;
    saveRun(run);
  } finally {
    free();
  }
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

/** Runs the card on, from its last step with the note of `back` for it when there is a new one, which is on that pull request. Gives back how the card stands then, and doesn't wait for it. */
function sendBack(watch: Watch, card: Worktree, seen: Run, back?: { note: Note; pull: Pull }): string {
  const name = issueOf(card, seen);
  const hold = holdOf(card.folder);
  const free = lockRun(card.folder);
  if (free === null) return running(card);
  const run = readRun(card.folder)!;
  if (!isDeepStrictEqual(run, seen)) {
    free();
    return "has just moved on"; // Another hive ran it meanwhile. The next pass sees where it is now.
  }
  if (back !== undefined) {
    const last = run.handoffs.at(-1)!;
    last.note = back.note;
    saveRun(run);
    noteDid(watch.repo, { name, text: `Sent back to ${last.step}, since ${whyBack(back.pull)}`, pull: numberOf(back.pull) });
  }
  watch.stuck.delete(card.folder);
  const go = async () => {
    const factory = readFactory(run.factory);
    const handoff = (handoff: Handoff) => {
      watch.on.handoff?.(nameOf(card), handoff);
      noteDid(watch.repo, { name, text: howEnded(factory, run) });
    };
    await runCard(factory, run, { handoff });
  };
  const work = go()
    .catch((error: unknown) => {
      if (!hold.isOn()) watch.stuck.set(card.folder, wrongWith(error)); // One that the human stopped isn't stuck once they go on with it.
    })
    .finally(() => {
      free();
      watch.working.delete(card.folder);
    });
  watch.working.set(card.folder, work);
  return running(card);
}

/** What an open pull request that problemOf finds something wrong with is sent back for, in a few words. */
function whyBack(pull: Pull): string {
  return pull.conflicts ? `${numberOf(pull)} conflicts with ${pull.base}` : `a check failed on ${numberOf(pull)}: ${pull.failed.join(", ")}`;
}

/** How the run's last step ended, and where the card goes from there. */
function howEnded(factory: Factory, run: Run): string {
  const { step, text, next: to, needsHuman } = run.handoffs.at(-1)!;
  if (needsHuman) return `${step} asks you`;
  if (to === null) return `${step} failed: ${firstLine(text)}`;
  const { next, gate, slices } = position(factory, run);
  const then = gate !== undefined ? ", and waits for your answer" : slices !== undefined ? ", and breaks the card down" : next === END ? "" : `, on to ${next}`;
  return `${step} is done${then}`;
}

/**
 * Closes the issue of a card that has merged, and removes its worktree and its
 * branch, or gives back why those are kept, with what became of the issue. The
 * issue goes first, since a card whose worktree is gone isn't looked at again.
 */
async function clearAway(watch: Watch, card: Worktree, pull: Pull): Promise<string | null> {
  const free = lockRun(card.folder);
  if (free === null) return "a hive is at work in it";
  try {
    const run = readRun(card.folder)!;
    const closing = run.closing ?? (await closeIssue(run.card));
    const kept = removeWorktree(card, pull.commit);
    if (kept === null) {
      const told = run.closing?.closed === null; // By how the card stood until now.
      watch.on.merged?.(nameOf(card), pull, told ? null : closing);
      noteDid(watch.repo, { name: issueOf(card, run), text: `Merged, ${numberOf(pull)}. Its worktree and branch are gone.`, pull: numberOf(pull) });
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

/** Says that an issue couldn't be closed, and why. */
export function leftOpen({ name, link, why }: Closing): string {
  return `hive couldn't close ${name}, so close it yourself: ${link}\n${why}`;
}

function running({ folder }: Worktree | OffBranch): string {
  const run = readRun(folder)!;
  const { next, slices } = position(readFactory(run.factory), run);
  if (slices !== undefined) return "its sub-issues are being made";
  const note = sentFor(run);
  const tests = readTests(folder);
  const { doing, since } = tests ?? { doing: "running", since: savedAt(folder) };
  const progress = tests === null ? null : progressOf(folder);
  return `${next} is ${doing}, since ${since.toTimeString().slice(0, 5)}${note === undefined ? "" : `, as its pull request ${note.problem}`}${progress === null ? "" : `: ${progress}`}`;
}

function nameOf({ folder }: Worktree | OffBranch): string {
  return path.basename(folder);
}

/** The name of the issue that the card came from, or the card's own when it came from none. */
function issueOf(card: Worktree, run: Run): string {
  return headOf(run.card).id ?? nameOf(card);
}

/** What GitHub calls the pull request, such as #12, which its link ends in. */
function numberOf({ url }: Pull): string {
  return `#${url.split("/").at(-1)}`;
}

function firstLine(text: string): string {
  return text.split("\n")[0]!;
}
