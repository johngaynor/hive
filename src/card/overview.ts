// Reads how each card of a repo stands, the label in Linear of its space, whether the repo has a watch,
// which routines run on it and which ended,
// which can be started there, whether each gives a card, where its hive.yaml
// says such a card goes, and the command that starts one, this computer's
// dispatcher and what it did, its notifier, its hive remote, and the version of this hive. The
// panel draws it, from what herdr/mods/hive/cards.ts prints, and the notifier
// goes by the cards. overviewOf also has what a chat is told of its space, and the
// dev instances that the hive.yaml in the main folder of the repo, or of each of several, names. It is
// given folders, and the repo is that of the
// first one in a checkout, or the one repo of the first that is a space's folder.
// But when the last one is the folder of a space with several repos, of which git
// opens at least two, that space decides, whatever the others are. It doesn't when
// that folder is in a checkout itself, or when a link in the space can't be
// followed or its repos/ can't be read, so that hive can't use the space.
// When the space that decides has several repos, it gives the cards of all of them, why for each repo whose cards it can't read, the teams whose issues are theirs, which of them have a watch, what their watches did, or why that can't be read, and the routines that run, ended and can be started on each, with why for each repo of which it can't read one, and where each repo's hive.yaml says a routine's card goes. With no repo, it still gives the dispatcher, the notifier, hive remote and the version. Of the
// dispatcher it asks which runs of a routine go on. It changes no card, and asks
// GitHub nothing, so the panel can have it read all the time.

import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { aboutSpace } from "../agent/chat-prompt.ts";
import { headOf } from "./card.ts";
import { sourceOf } from "./source.ts";
import { COMMANDS_FILE, parseHiveFile } from "../repo/commands.ts";
import { orderedAt, readEnded } from "../routine/ended.ts";
import type { EndedRoutine } from "../routine/ended.ts";
import { END, FactoryError } from "../factory/factory.ts";
import type { Factory } from "../factory/factory.ts";
import { factoryFor } from "./run-factory.ts";
import { judgeAtWork, linesOf, logOf, readDidOrThrow, readDispatched, readLogOrThrow, stepsIn } from "./log.ts";
import type { Did, Entry } from "./log.ts";
import { ORIGIN_HEAD, hasOrigin, readAt } from "../git/origin.ts";
import { NoGitInMain, NoGitThere } from "../git/place.ts";
import { countOf, saidOf } from "../runner/progress.ts";
import { dispatcherOf, notifierOf } from "../runner/reach.ts";
import { remoteOf } from "../remote/files.ts";
import { MOST_TIMES, atEnd, isFinished, issuesShown, nextOf, position, ranTooOften, sentFor, waitsFor } from "./position.ts";
import { routineToStart } from "../routine/routine.ts";
import type { ToStart } from "../routine/routine.ts";
import { findRoutines, fromOf, routinesOfFactory, withFactory } from "../routine/source.ts";
import type { Found, OfFactory, RoutineFrom } from "../routine/source.ts";
import { readRuns } from "../runner/runs.ts";
import { standsHere } from "../runner/stands.ts";
import { HiveError, saidBy } from "../error.ts";
import { PsFailed } from "../lock.ts";
import { plain } from "../plain.ts";
import { SpacesUnread, asOnDisk, factoryOf, linkedRepos, openedRepos, repoOfSpace, spaceAt, spaceLabel, spaceLabels } from "../space/space.ts";
import type { LinkedRepo, OtherRepo } from "../space/space.ts";
import { readDev } from "../repo/dev.ts";
import type { DevRead } from "../repo/dev.ts";
import { checkoutOf, git, neverStarted, works, worksOnceStarted } from "../git/git.ts";
import { routineRunning } from "../routine/routine-note.ts";
import { isLocked, readRun, runnerOf, savedAt } from "./run-file.ts";
import type { Run } from "./run-types.ts";
import { hadIt, haveIt, haveItText, sessionToTake } from "./taken.ts";
import type { Had } from "./taken.ts";
import { limitWaitText, readLimitWait } from "../agent/limit-wait.ts";
import { readSubagents, subagentsCount, subagentsText } from "../agent/subagents.ts";
import type { OpenSubagents } from "../agent/subagents.ts";
import { TO_RUN, readTests, runsHere, testersIn } from "../runner/tests-report.ts";
import { readLook, readSeen, watchOf } from "../watch/file.ts";
import type { Need } from "../watch/file.ts";
import { cutOffStart, hasGone, offBranch, worktreesOf } from "../git/worktree.ts";
import { stoppedText } from "../agent/resets.ts";
import type { OffBranch, Worktree } from "../git/worktree.ts";

/** How a card stands, those that need the human first. After its steps it waits on its pull request, and it is finished once that has merged. */
const STATUSES = ["Stuck", "No PR", "Approve?", "Asking", "See PR", "Working", "On PR", "Finished"] as const;

/** This hive, which is the one that the panel is linked from when the panel reads this, for the commands that the panel runs. */
export const HIVE = ["node", path.join(import.meta.dirname, "../cli.ts")];

/** A status, and what there is to say about it. */
interface Stand {
  status: (typeof STATUSES)[number];
  text: string;
  /** What it asks the human, when it waits for an answer. */
  asks?: Asks | null;
  /** The link of its pull request, when the watch that runs now saw it. */
  link?: string | null;
  /** How `hive resume` goes on with it, when it does. */
  resume?: Resume | null;
  /** How `hive answer` does, with what to do differently, when it does. */
  answer?: Way | null;
  /** How `hive take` opens the session of its step, when it can. */
  take?: Way | null;
  /** Why it can't, when the step has no session to open, or hive can't tell which. */
  noTake?: string | null;
  /** How `hive stop` stops it, when it is running. */
  stop?: Way | null;
  /** The command of `hive follow`, which prints what its step is doing, when it is running. */
  follow?: string[] | null;
  /** Whether the human has its step now, so that there is nothing to stop or to follow. */
  yours?: boolean;
  /** The step that it is stuck at, when the human had that since its last hand-off. */
  had?: Had | null;
  /** What the last step to say anything said, when the card is stuck. */
  said?: Said | null;
  /** How far its tests are, when hive runs them. */
  tests?: TestsOf | null;
}

/** How far the tests of a working card are, as countOf counts them, for the bar in its row. */
interface TestsOf {
  ended: number;
  failed: number;
  /** How many there are, or null when that isn't known, or more than that have ended. */
  all: number | null;
  /** Whether `all` is an estimate. It says nothing when `all` is null. */
  about: boolean;
  /** The card's `text` without the count, which the bar's row has. */
  line: string;
}

/** A way to go on with a stuck card, or to stop one that is running. */
interface Way {
  /**
   * Of a stuck card, it tells this stop from any other, of this card or another. A resume that crashes again leaves the same hand-offs, so it has the card's `since` too. All the ways from one stop have the same key, since only one of them can be taken.
   *
   * Of one that is running, it is the card's alone, whichever hive runs it. That hive ends before its agent does, so a key with its pid would change while hive stop still waits.
   */
  key: string;
  /** The command that does it, in the card's folder. `hive answer` takes the answer at its end. */
  command: string[];
}

/** What resumes a stuck card. */
interface Resume extends Way {
  /** The step that `hive resume` runs, or null when it runs none, since the card was broken down and it only finishes that. */
  step: string | null;
}

export interface Card extends Stand {
  /** The name of the issue it came from, such as LAB-123 or #12, or null when the human wrote it. */
  id: string | null;
  /** Its first line, without that name. */
  title: string;
  /** Its worktree's name, and the worktree. */
  name: string;
  folder: string;
  /** Since when, in milliseconds since 1970. */
  since: number;
  /** When its run began, in milliseconds since 1970, or null when it has no run that can be read, or one from before hive kept that. */
  started: number | null;
  /** Its factory's steps, in order, less those that only a label it doesn't have leads to, and how many of them are behind it. It stands on the one after those. */
  steps: string[];
  at: number;
  /** The folder of the factory that its run goes through, as the run saved it, its own when it was expanded, or null when it has no run. */
  factory: string | null;
  /** The model that the step it stands on runs on, as its factory names it. Empty when the factory names none, or it stands on no step. */
  model: string;
  /** What its steps have cost so far, in US dollars, as Claude Code works it out, or null when the log doesn't say. */
  cost: number | null;
  /** The process of the hive that runs it, or null when none does. */
  pid: number | null;
  /** What it asks the human, or null when it doesn't wait for an answer. */
  asks: Asks | null;
  /** The link of its pull request, or null when it has none, or no watch that runs now has seen it. */
  link: string | null;
  /** The link of the issue it came from, as its text gives it, or null when the human wrote it. */
  issue: string | null;
  /** What resumes it, or null when `hive resume` doesn't go on with it. */
  resume: Resume | null;
  /** What tells it what to do differently, or null when it isn't stuck, or `hive answer` doesn't take that. */
  answer: Way | null;
  /** What opens the session of the step that it is stuck at, for the human to go on with, or null when it isn't stuck at a step, or that has no session to open, or hive can't tell which. */
  take: Way | null;
  /** Why `take` is null for the step that it is stuck at, or null when it isn't, or the card isn't stuck at a step. A benchmark's trial has neither this nor `take`, since no one takes a step of it over. */
  noTake: string | null;
  /** What stops it, or null when it isn't running, or the human has its step. */
  stop: Way | null;
  /** The command that prints what its step is doing, to be run in its folder, or null when it isn't running, or the human has its step. */
  follow: string[] | null;
  /** Whether the human has its step now, in the session that hive take has open. That is then the process in `pid`. */
  yours: boolean;
  /** The step that it is stuck at, when the human had that since its last hand-off, or null when they didn't, or the card isn't stuck at a step. */
  had: Had | null;
  /** What the last step to say anything said, or null when the card isn't stuck, or none has. */
  said: Said | null;
  /** The commands that clear it away, for the human to run, or null when its start wasn't cut off. */
  clear: string[] | null;
  /** How many subagents its agent has open, or 0 when none is, or no hive that is still going says so. */
  subagents: number;
  /** How far its tests are, or null when it isn't at them, or its line says that it waits to run them. */
  tests: TestsOf | null;
  /** The name of its repo in its space, when the cards are those of a space with several repos, or else null. */
  repo: string | null;
}

/** A repo of a space whose cards couldn't be read, by the name of its link in the space's repos/, and why. */
export interface UnreadRepo {
  name: string;
  why: string;
}

/** What a space with several repos has to list the issues of all of them, to start a routine on one, and to start their watches. */
interface Across {
  /** The space's folder, which tells whose issues were read, where `hive do --repo` starts a routine, and where `hive watch` starts the watch of each repo. */
  folder: string;
  /** The command that starts a watch for every repo of the space, in that folder. It is of the hive that the panel is linked from. */
  watch: string[];
  /** The key of each Linear team that a repo of the space names in the `issues` of its hive.yaml, on origin's default branch as last fetched, once each. */
  teams: string[];
  /** Each repo that git opens, with the names of all of its links, any of which a `Repo/` label can have. */
  repos: LinkedRepo[];
  /** The repos of the space whose team can't be told, each with why: those that git can't open, and those that placeAcross throws for. A team that only they name is missing from `teams`. */
  unread: UnreadRepo[];
}

/** Whether a watch runs for a repo of a space, by the name of its link in the space's repos/. When that can't be read, `running` is null and `why` says why. */
export interface RepoWatch {
  name: string;
  running: boolean | null;
  /** The process of its watch, and since when, in milliseconds since 1970, or null when none runs or that can't be read. */
  process: Watch["running"];
  why: string | null;
}

/** One thing that a watch of a repo of a space did, with the name of the repo's link in the space's repos/. */
interface RepoDid extends Did {
  repo: string;
}

/** The run of each card, by the card's folder. */
type Runs = Map<string, Run>;

/** All that a step said as it ended, or why its session gave no answer. */
interface Said {
  step: string;
  text: string;
  /** The Claude Code session that ran it, or null when it ended before it had one. */
  session: string | null;
}

interface Asks {
  /** Tells this question from any other, of this card or another. */
  key: string;
  /** All that the step said, and after it what the gate asks, when it waits at one of the spec's. */
  text: string;
  /** The step's brief of it, in at most five lines, or null when its hand-off has none, as one from before hive kept briefs. */
  brief: string | null;
  /** The answer that goes with what the step recommends, or that approves. */
  quick: string;
  /** The command that answers it, in the card's folder, once the answer is added at its end. */
  command: string[];
}

interface Watch {
  /** The process that watches the repo, and since when, in milliseconds since 1970, or null when none does. */
  running: { pid: number; since: number } | null;
  /** When it last looked, in milliseconds since 1970, or null when it has yet to. With none running, it is when the last one did, or null when that isn't known. */
  looked: number | null;
  /** What the watch that runs now says needs the human that isn't a card. */
  needs: Need[];
  /** What the repo's watches did, the newest first, whether or not one runs now. */
  did: Did[];
  /** Why that can't be read, or null when it can. */
  didProblem: string | null;
  /** The command that starts one, in the repo's main folder. It is of the hive that the panel is linked from. */
  start: string[];
}

/** A routine that runs, however it was started. */
interface RunningRoutine {
  name: string;
  /** The process of the hive that does it, and since when, in milliseconds since 1970. */
  pid: number;
  since: number;
  /** How many of its runs of the tests have ended by themselves. */
  ended: number;
  /** How many wait for their turn, or null when the dispatcher can't say which go on. */
  waiting: number | null;
  /** The name of its repo in its space, when the routines are those of a space with several repos. */
  repo?: string;
}

interface Routines {
  running: RunningRoutine[];
  /** Those that ended, with a report or without one, the newest first, each with its repo's name as a running one has it. */
  ended: (EndedRoutine & { repo?: string })[];
  /** Each routine that hive do lists, in its order, as routinesToStart gives them, and where it comes from. None with no checkout. In a space with several repos, each is there for each repo, by repo, with the repo's name and its own `issues`. */
  can: (ToStart & { from: RoutineFrom; repo?: string; issues?: string | null })[];
  /** There, and true, while the commit that routines/source.yaml names isn't fetched yet, so that `can` has none of the routines there. Not there with no checkout. */
  unfetched?: true;
  /** There, and true, while an import isn't fetched yet that the factory of the repo, or of one of several, gets routines from, so that `can` has none of these. */
  importUnfetched?: true;
  /** The command that starts one in the repo's main folder, once its name is added at the end, or null with no checkout. In a space with several repos, it does so in the space's folder, once `--repo`, the repo's name and the routine's are added. It is of the hive that the panel is linked from. */
  start: string[] | null;
  /** Where a routine's card is made an issue, such as `github` or the key of a team, as the repo's hive.yaml says on origin's default branch as last fetched. Null when it names no place, or that can't be read or used, with no checkout, and in a space with several repos, where each of `can` has its own. */
  issues: string | null;
}

/** What is printed of the routines. */
export interface RoutinesHere extends Routines {
  /** The repos of the space in whose folder you are of which routines are missing, each with why: those that git can't open, and in a space with several repos also those of which a routine can't be read, or none can. */
  unread: UnreadRepo[];
}

export interface Dispatcher {
  /** The process of the one that runs on this computer, and since when, in milliseconds since 1970, or null when none does. */
  running: Watch["running"];
  /** What the dispatchers of this computer did, the newest first, whether or not one runs now. */
  did: Did[];
  /** Why that can't be read, or null when it can. */
  didProblem: string | null;
  /** The command that starts one, and the folder to run it in. It is of the hive that the panel is linked from. */
  start: string[];
  folder: string;
}

/**
 * The repo's main folder, the label in Linear of its space, its cards, those that need the human first, and its watch.
 * The last of the folders is the Herdr space's own, or "" when it has none, and those before it are its terminals', the nearest first. When the last is the folder of a space with several repos, of which git opens at least two, all is as for that folder alone, wherever the terminals are. That isn't so when that folder is in a checkout itself, or when hive can't use the space, since a link in it can't be followed or its repos/ can't be read.
 * Otherwise the repo is decided by the first of the folders that is in a checkout or is a space's folder. A space's folder stands for the space's one repo. With no one repo, there is none of these but the cards and the label of a space with several, and `noRepo` says why when the folder that decided is that of a space with several repos or none. A folder in a worktree in which hive runs no git, since its .git was replaced, or in a main folder in which it runs none, since the git folder has a commondir, is passed over, and when no other decides, `noRepo` says why the first such one was.
 * In the folder of a space with several repos, `cards` are those of all of them, each with its repo's name, `repos` has each that git opens by name and main folder, for a chat to be told too, and `across` has the space's folder, with what its issues are listed by and the command that starts its watches there. Everywhere else, and when git opens fewer than two of them, `repos` and `across` are null. The rest is as with no repo there, since it is for one.
 * In a space's folder, `unread` has the space's repos that git can't open, and of several also those whose cards can't be read, each with why. Their cards are missing from `cards`. A link that can't be followed is in neither: hive then can't use the space, so there are no cards at all, and `noRepo` says why.
 * `closed` has the folder of each worktree that can't be opened, of the repos whose cards were read. If it is a card's, the card is missing from `cards` though it may still be under way. When none of the folders decides, and `noRepo` is null, it has each of them that has a .git, though git can't open it, or that can't be opened to see whether it has one.
 * `watches` says whether a watch runs for each repo of a space with several, and as which process, by name, also for one that git can't open or whose cards can't be read. It is null wherever `repos` is.
 * `did` has what the watches of each repo of such a space did, by repo and then the newest first, whether or not one runs now, without those of a repo whose lines can't be read, or that git can't open, which `didUnread` has, each with why. Both are null wherever `repos` is.
 * The label is null when the repo is in no space or in several, so that the panel can't tell which issues are its own. `space` is the first of the folders that is a space's folder, by the name that it has on the disk, as the labels have it, or null when none is. When hive can't tell whether a folder is one, since it can't open ~/.hive, say, that counts as one too, and `spaceUnsure` is true.
 * `reposIn` has the names of the repos that git opens of each space whose folder is among the folders, by that folder, named as `space` is, whichever folder decides. One that hive can't use isn't there, so a repo is surely gone from a space only when the space is there without it. When the last folder decides for all, only its space is there.
 * `labels` has the labels of the spaces that the cards are or may be of, in order: with one repo, of each space that it is in, and of each where hive can't tell, since it can't list its links or follow one of them, and with those of a space with several, of that space. `allLabels` says whether these are all of them. It is false with several repos, as each may be in other spaces too, with none, and while hive can't list its spaces, when only the spaces among the folders are looked at. `namesIn` has, with one repo, by each of these labels, the names that the repo has in that space, those of the links that lead to it, or null when hive can't tell them all. With several repos each card has its repo's name itself, so it is empty, as with none.
 * `noGitIn` is the worktree or the main folder that `noRepo` says hive runs no git in, as `folder`, with `main` true for a main folder, and as `gone` whether a worktree has no .git at all, as while hive clears it away. It is null when `noRepo` says anything else.
 * `runs` gets the run of each card, by the card's folder, from the same reading as the card. A card that has none, or whose run can't be read, gets no entry.
 */
export function cardsOf(folders: string[], runs: Runs = new Map()): { repo: string | null; label: string | null; labels: string[]; allLabels: boolean; namesIn: Record<string, string[] | null>; cards: Card[]; closed: string[]; watch: Watch | null; space: string | null; spaceUnsure: boolean; reposIn: Record<string, string[]>; noRepo: string | null; noGitIn: NoGitIn | null; repos: OtherRepo[] | null; across: Across | null; unread: UnreadRepo[]; watches: RepoWatch[] | null; did: RepoDid[] | null; didUnread: UnreadRepo[] | null } {
  const own = folders.at(-1) ?? "";
  folders = folders.filter((folder) => folder !== "");
  const spaces = folders.map(oneRepoOf);
  const whole = own === "" ? null : spaces.at(-1)!;
  const refused: HiveError[] = [];
  const isInCheckout = (folder: string) => {
    try {
      return checkoutOf(folder) !== null;
    } catch (error) {
      if (!(error instanceof HiveError)) throw error;
      refused.push(error);
      return false;
    }
  };
  if (folders.length > 1 && whole !== null && whole.repo === null && whole.repos !== null && !isInCheckout(own)) return cardsOf([own], runs);
  const found = folders.find((_, i) => spaces[i] !== null) ?? null;
  const spaceUnsure = found !== null && !canTellSpace(found);
  const space = found === null || spaceUnsure ? found : asOnDisk(found);
  const reposIn = Object.fromEntries(folders.flatMap((folder, i) => {
    const names = spaces[i]?.opened ?? null;
    return names === null ? [] : [[asOnDisk(folder), names]];
  }));
  const none = { repo: null, label: null, labels: [], allLabels: false, namesIn: {}, cards: [], closed: [], watch: null, space, spaceUnsure, reposIn, noGitIn: null, repos: null, across: null, unread: [], watches: null, did: null, didUnread: null };
  for (const [i, folder] of folders.entries()) {
    if (isInCheckout(folder)) return { ...cardsIn(folder, runs, folders), space, spaceUnsure, reposIn, noRepo: null, noGitIn: null, repos: null, across: null, unread: [], watches: null, did: null, didUnread: null };
    const found = spaces[i] ?? null;
    if (found === null) continue;
    // Not by spaceLabel, which can't tell the space of a repo that is in another one too.
    const label = `Space/${path.basename(asOnDisk(folder))}`;
    if (found.repo !== null) return { ...cardsIn(found.repo, runs, folders), space, spaceUnsure, reposIn, noRepo: null, noGitIn: null, repos: null, across: null, unread: found.unread, watches: null, did: null, didUnread: null };
    if (found.repos === null) return { ...none, noRepo: found.noRepo, unread: found.unread };
    const { cards, closed, unread } = cardsAcross(found.repos, runs);
    return { ...none, label, labels: [label], cards, closed, noRepo: found.noRepo, repos: found.repos, across: acrossOf(folder, found.unread), unread: [...found.unread, ...unread], watches: watchesOf(found.repos, found.unread), ...didAcross(found.repos, found.unread) };
  }
  const [first] = refused;
  if (first === undefined) return { ...none, closed: folders.filter((folder) => !hasGone(folder)), noRepo: null };
  return { ...none, noRepo: plain(first.message), noGitIn: noGitInOf(first) };
}

/** The folder that hive runs no git in, as cardsOf gives it. */
interface NoGitIn {
  folder: string;
  gone: boolean;
  main?: true;
}

/** The folder that `error` says hive runs no git in, or null when it says anything else. */
function noGitInOf(error: HiveError): NoGitIn | null {
  if (error instanceof NoGitThere) return { folder: error.folder, gone: error.gone };
  return error instanceof NoGitInMain ? { folder: error.folder, gone: false, main: true } : null;
}

/** Whether hive can tell if `folder` is a space's folder. */
function canTellSpace(folder: string): boolean {
  try {
    spaceAt(folder);
    return true;
  } catch (error) {
    if (error instanceof SpacesUnread) return false;
    throw error;
  }
}

/** What the space in `folder`, which has several repos, has for the issues and the watches of all of them. `closed` has those that git can't open, whose teams can't be told either. `github` is no team, and a repo that names no place adds none. */
function acrossOf(folder: string, closed: UnreadRepo[]): Across {
  const repos = linkedRepos(folder);
  const teams = new Set<string>();
  const unread = [...closed];
  for (const { name, folder: main } of repos) {
    try {
      const place = placeAcross(main);
      if (place !== null && place !== "github") teams.add(place);
    } catch (error) {
      unread.push({ name, why: whyOf(error) }); // Any error, as one from git, which isn't a HiveError.
    }
  }
  return { folder, watch: [...HIVE, "watch"], teams: [...teams], repos, unread };
}

/**
 * The same as placeOf, for a repo of a space with several, which can have no ORIGIN_HEAD. With no origin, it then names no
 * place, since no run starts in it. A clone of an origin that had no commit yet is taken to name none, as long as git
 * knows no branch of origin there, though its origin may have a commit by now. For any other it throws, and says what to do.
 */
export function placeAcross(repo: string): string | null {
  // Only whether the ref is there: when git can't read its commit, placeOf throws what git says of that.
  if (works(repo, "rev-parse", "--verify", "--quiet", ORIGIN_HEAD)) return placeOf(repo);
  if (!hasOrigin(repo)) return null;
  const setHead = "git fetch origin && git remote set-head origin --auto";
  if (git(repo, "for-each-ref", "--count=1", "refs/remotes/origin") !== "") throw new HiveError(`git doesn't know origin's default branch in ${repo}. Run there: ${setHead}`);
  // A clone of an origin with no commit has a branch that follows origin's, though there is none of origin's here. After git remote add there is neither, so then origin may just not have been fetched.
  if (works(repo, "config", "--local", "--get-regexp", "^branch\\..*\\.remote$", "^origin$")) return null;
  throw new HiveError(`git knows no branch of origin in ${repo}. Push a first commit if origin has none. Then run there: ${setHead}`);
}

/** Of a space's folder, its one repo, or why it has none, which hive says as a HiveError, with those that git opens when they are several. `unread` has those that git can't open, which hive doesn't count when it looks for the one. `opened` has the names of all that git opens, or null when hive can't use the space. Null when the folder is no space's. */
export function oneRepoOf(folder: string): ({ opened: string[] | null; unread: UnreadRepo[] } & ({ repo: string; noRepo: null } | { repo: null; noRepo: string; repos: OtherRepo[] | null })) | null {
  try {
    const repo = repoOfSpace(folder, true); // `unread` has the link that it passes over, with why.
    if (repo === null) return null;
    const { repos, closed } = openedRepos(folder);
    return { repo, noRepo: null, opened: repos.map(({ name }) => name), unread: shownWhys(closed) };
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    const noRepo = plain(error.message);
    if (error instanceof SpacesUnread) return { repo: null, noRepo, repos: null, opened: null, unread: [] }; // openedRepos would throw the same again.
    const { repos, closed } = openedRepos(folder);
    // One repo that is linked twice is no several, also beside one that git can't open.
    return { repo: null, noRepo, repos: repos.length > 1 ? repos.map(({ name, main }) => ({ name, folder: main })) : null, opened: repos.map(({ name }) => name), unread: shownWhys(closed) };
  }
}

/** Why something can't be read, as saidBy has it, to be shown: with signs for the control characters, as others wrote it. */
export function whyOf(error: unknown): string {
  return plain(saidBy(error));
}

/** The same `unread`, with each why to be shown, as whyOf has it. */
function shownWhys(unread: UnreadRepo[]): UnreadRepo[] {
  return unread.map(({ name, why }) => ({ name, why: plain(why) }));
}

/** The `lines` of what a service did, which are from the oldest to the newest, as the panel shows them: the newest first, with signs for the control characters. The `pull` has them too, so that it is still in the text. */
function shownDid(lines: Did[]): Did[] {
  return lines.reverse().map((line) => ({ ...line, name: plain(line.name), text: plain(line.text), ...(line.pull === undefined ? {} : { pull: plain(line.pull) }) }));
}

/** The cards of all of `repos`, each with its repo's name, in the order of one repo's, and the worktrees that can't be opened, as `closed`. One whose cards can't be read leaves the others as they are, and is in `unread` with why. */
function cardsAcross(repos: OtherRepo[], runs: Runs): { cards: Card[]; closed: string[]; unread: UnreadRepo[] } {
  const cards: Card[] = [];
  const closed: string[] = [];
  const unread: UnreadRepo[] = [];
  for (const { name, folder } of repos) {
    try {
      const its = cardsIn(folder, runs);
      cards.push(...its.cards.map((card) => ({ ...card, repo: name })));
      closed.push(...its.closed);
    } catch (error) {
      unread.push({ name, why: whyOf(error) }); // Any error, as one from git, which isn't a HiveError.
    }
  }
  return { cards: cards.sort(byNeed), closed, unread };
}

/** Whether a watch runs for each of `repos`, and as which process, and that it isn't known for those in `closed`, which git can't open, all by name. One that can't be read leaves the others as they are. */
export function watchesOf(repos: OtherRepo[], closed: UnreadRepo[]): RepoWatch[] {
  const opened = repos.map(({ name, folder }): RepoWatch => {
    try {
      const process = inMilliseconds(watchOf(folder));
      return { name, running: process !== null, process, why: null };
    } catch (error) {
      return { name, running: null, process: null, why: whyOf(error) }; // Any error, as in cardsAcross.
    }
  });
  return [...opened, ...closed.map(({ name, why }) => ({ name, running: null, process: null, why }))].sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** What the watches of each of `repos` did, by repo and then the newest first, each line with its repo's name. One whose lines can't be read leaves those of the others as they are, and is in `didUnread` with why, as are those in `closed`, which git can't open, all by name. */
function didAcross(repos: OtherRepo[], closed: UnreadRepo[]): { did: RepoDid[]; didUnread: UnreadRepo[] } {
  const did: RepoDid[] = [];
  const didUnread = [...closed];
  for (const { name, folder } of repos) {
    try {
      did.push(...shownDid(readDidOrThrow(folder)).map((line) => ({ ...line, repo: name })));
    } catch (error) {
      didUnread.push({ name, why: whyOf(error) }); // Any error, as in cardsAcross.
    }
  }
  // Those names are only shown, while the one of a line of `did` is looked up in `watches`.
  return { did, didUnread: didUnread.sort((a, b) => (a.name < b.name ? -1 : 1)).map(({ name, why }) => ({ name: plain(name), why })) };
}

/** Orders cards by status, those that need the human first, and then the newest first. */
export function byNeed(a: Card, b: Card): number {
  return STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status) || b.since - a.since;
}

/** All that cardsOf gives of the repo that `checkout` is of, where `folders` are those that cardsOf looks in, and `runs` is as it has it. */
function cardsIn(checkout: string, runs: Runs, folders: string[] = []) {
  const closed: string[] = []; // Those that can't be opened.
  const gone: string[] = []; // Those that have lost their .git.
  const { repo, worktrees } = worktreesOf(checkout, ({ folder }) => closed.push(folder), (folder) => gone.push(folder));
  const log = logIn(repo);
  const watch = readWatch(repo);
  const cards = worktrees.flatMap((worktree) => look(repo, worktree, log, watch.running, { runs }) ?? []);
  // A space may still link to one that is closed or gone.
  const { labels, all, names } = spaceLabels([repo, ...worktrees.map(({ folder }) => folder), ...closed, ...gone], folders);
  return { repo, label: unlessGone(() => spaceLabel(checkout)), labels, allLabels: all, namesIn: names, cards: cards.sort(byNeed), closed, watch };
}

/** The lines of the log of the repo whose main folder is `repo`, or null when it is there and can't be read. */
function logIn(repo: string): Entry[] | null {
  const file = logOf(repo);
  return unlessGone(() => readLogOrThrow(file));
}

/** Whether `error` may be so only for now, so that what failed can be tried again later: ps can't say which processes are going, or git couldn't be started. */
export function isForNow(error: unknown): boolean {
  return error instanceof PsFailed || neverStarted(error);
}

/** How the card in the worktree `folder` of the repo whose main folder is `repo` stands, with the status and the text that cardsOf gives, or null when that worktree isn't there any more. Throws a HiveError with the reason when cardsOf has no such card though the worktree is there, and an error that isForNow says yes to as it is. */
export function standOf(repo: string, folder: string): Pick<Card, "status" | "text"> | null {
  let why = "git doesn't list the worktree in this folder, as when it was moved by hand, which git worktree repair puts right when you run it here.";
  const { worktrees } = worktreesOf(repo, (closed, error) => {
    if (closed.folder === folder) why = `its worktree can't be opened: ${(error as Error).message}`;
  });
  const worktree = worktrees.find((one) => one.folder === folder);
  if (worktree !== undefined) {
    const card = look(repo, worktree, logIn(repo), inMilliseconds(watchOf(repo)), { failsForNow: true });
    if (card !== null) return { status: card.status, text: card.text };
    why = "its worktree has no run any more";
  }
  if (hasGone(folder)) return null;
  throw new HiveError(`hive can't tell how this card stands, since ${why}`);
}

/** How long the dispatcher has to say which runs go on, in milliseconds, since the cards wait for that too. */
const ASKS = 2000;

/** The routines that run on the repo that `checkout` is of, those that ended, those that can be started there, the command that starts one, and where a routine's card goes. With no checkout, there are none. The dispatcher is asked only when one runs. `found` is what findRoutines gives of the routines that hive has for every repo, with no fetch, as the panel asks no network. Those of the factory that the repo's cards go through can be started too. */
export async function routinesOf(checkout: string | null, found: ToList = findRoutines({ fetch: false })): Promise<Routines> {
  if (checkout === null) return { running: [], ended: [], can: [], start: null, issues: null };
  const { repo, going, ended } = routinesIn(checkout);
  const ofFactory = ofFactoryOn(repo);
  return { running: await runningOf(going), ended, can: toStartWith(found, ofFactory), ...unfetchedIn(found, [ofFactory]), start: [...HIVE, "do"], issues: issuesOf(repo) };
}

/** What the view Routines needs of what findRoutines gives. */
type ToList = Pick<Found, "folders" | "unfetched">;

/** The routines of the factory that the cards of the repo go through, found with no fetch, or null when hive can't tell which factory that is, such as of a repo in no space. hive do says why. */
const ofFactoryOn = (repo: string): OfFactory | null => unlessGone(() => routinesOfFactory(factoryOf(repo, { fetch: false }), { fetch: false }));

/** What can be started of `found` with the routines `ofFactory`, each with where it comes from. `read` gives what routinesToStart does for one folder. */
const toStartWith = (found: ToList, ofFactory: OfFactory | null, read = (folder: string) => routinesToStart([folder])) =>
  withFactory(found, ofFactory).folders.flatMap((folder) => read(folder).map((routine) => ({ ...routine, from: fromOf(folder, ofFactory) })));

/** `unfetched` and `importUnfetched` of Routines, each only while it is so. `ofFactories` has what ofFactoryOn gives of each repo. */
const unfetchedIn = ({ unfetched }: ToList, ofFactories: (OfFactory | null)[]): Pick<Routines, "unfetched" | "importUnfetched"> => ({
  ...(unfetched ? { unfetched } : {}),
  ...(ofFactories.some((one) => one?.unfetched) ? { importUnfetched: true } : {}),
});

/**
 * The routines of what cardsOf `read`: those of its one repo, as routinesOf gives them, or those that run, ended and can be started on each repo of a space with several, each with its repo's name. The running ones and those to start are by repo, and the ended ones are the newest 100 of each, the newest first across them.
 * A repo of which a routine can't be read, or none can, is in `unread` once, with the first why. All that can be read is there, also of that repo, and so are those to start there, as hive do says why when it can't. `found` is as for routinesOf.
 */
export async function routinesHere({ repo, repos, unread }: Pick<ReturnType<typeof cardsOf>, "repo" | "repos" | "unread">, found: ToList = findRoutines({ fetch: false })): Promise<RoutinesHere> {
  if (repos === null) return { ...(await routinesOf(repo, found)), unread };
  // The others in it are repos whose cards can't be read, though their routines may be.
  const missing = unread.filter(({ name }) => !repos.some((repo) => repo.name === name));
  const missedOn = (name: string): Missed => (error) => {
    if (!missing.some((repo) => repo.name === name)) missing.push({ name, why: whyOf(error) }); // Any error, as in cardsAcross.
  };
  const onEach = repos.flatMap(({ name, folder }) => {
    try {
      const { going, ended } = routinesIn(folder, missedOn(name));
      return [{ going: going.map((routine) => ({ ...routine, repo: name })), ended: ended.map((routine) => ({ ...routine, repo: name })) }];
    } catch (error) {
      missedOn(name)(error);
      return [];
    }
  });
  const running = await runningOf(onEach.flatMap(({ going }) => going));
  const ended = onEach.flatMap(({ ended }) => ended).sort((a, b) => orderedAt(b) - orderedAt(a));
  /** What routinesToStart gives for each folder, so that what several repos have is read once. Where it comes from isn't in it, since that can differ by repo. */
  const read = new Map<string, ToStart[]>();
  const toStart = (routine: string): ToStart[] => {
    const known = read.get(routine) ?? routinesToStart([routine]);
    read.set(routine, known);
    return known;
  };
  const ofFactories = repos.map(({ folder }) => ofFactoryOn(folder));
  const can = repos.flatMap(({ name, folder }, i) => {
    const issues = issuesOf(folder);
    return toStartWith(found, ofFactories[i]!, toStart).map((routine) => ({ ...routine, repo: name, issues }));
  });
  return { running, ended, can, ...unfetchedIn(found, ofFactories), start: [...HIVE, "do"], issues: null, unread: missing };
}

/** Is told why a routine of a repo can't be read, which leaves it out. */
type Missed = (error: unknown) => void;

/** A routine that runs, as its checkout says it, what is told when more of it can't be read, and the name of its repo when it is one of several. */
interface Going {
  folder: string;
  name: string;
  pid: number;
  since: Date;
  missed: Missed;
  repo?: string;
}

/** The main folder of the repo that `checkout` is of, the routines that run on it and those that ended. With no `missed`, as in one repo, those that can't be read are left out with no word. */
function routinesIn(checkout: string, missed: Missed = () => {}): { repo: string; going: Going[]; ended: EndedRoutine[] } {
  const { repo, worktrees } = worktreesOf(checkout, ({ branch }, error) => {
    if (branch === null) missed(error); // A routine's checkout is on no branch, so one on a branch is a card's, or the human's.
  });
  const going = worktrees.flatMap(({ folder }) => {
    const routine = inCheckout(folder, missed, () => routineRunning(folder));
    return routine === null ? [] : [{ folder, missed, ...routine }];
  });
  return { repo, going, ended: readEnded(repo, missed) };
}

/** The routines of `going`, with how many of the runs of each have ended and wait. The dispatcher is asked once for all of them, and only when there is one. */
async function runningOf(going: Going[]): Promise<RunningRoutine[]> {
  if (going.length === 0) return [];
  const testing = await standsHere(ASKS).then((stands) => stands?.running ?? [], () => null);
  return going.flatMap(({ folder, since, missed, ...routine }) => inCheckout(folder, missed, () => {
    const ended = readRuns(folder).ended.length;
    return { ...routine, since: since.getTime(), ended, waiting: testing && waitingIn(folder, testing) };
  }) ?? []);
}

/** What `read` finds in a routine's checkout, or null when it can't be read. `missed` is told why, unless the checkout went meanwhile, as when the routine has just ended. */
function inCheckout<T>(folder: string, missed: Missed, read: () => T): T | null {
  try {
    return read();
  } catch (error) {
    if (!hasGone(folder)) missed(error);
    return null;
  }
}

/** Each routine in `folders`, in their order, with what it does and whether it gives a card. Of one whose import isn't fetched yet, it says that in place of the card, since the panel asks no network and a fetch can take over a minute. One that can't be read for any other reason is left out, as hive do would say why when it is started. */
export function routinesToStart(folders: string[]): ToStart[] {
  return folders.flatMap((folder) => unlessGone(() => routineToStart(folder)) ?? []);
}

/**
 * Where the repo's hive.yaml says a routine's card goes, whose team also has the repo's issues, in the commit of
 * ORIGIN_HEAD. Origin isn't asked, as the panel asks no network. Null when that names no place, or has no such file. It
 * throws when there is no such ref, or the file can't be read or used.
 */
function placeOf(repo: string): string | null {
  const file = readAt(repo, ORIGIN_HEAD, COMMANDS_FILE);
  return file === null ? null : parseHiveFile(file).issues;
}

/** The same, for the view Routines, but null also when it can't be told. */
function issuesOf(repo: string): string | null {
  return unlessGone(() => placeOf(repo));
}

/** How many runs of the tests in a routine's checkout wait, when the dispatcher's workers have those of the checkouts in `testing`. One that began before the dispatcher did goes on here without it, unless it still waits for its turn on this computer. */
function waitingIn(folder: string, testing: string[]): number {
  const going = testing.filter((checkout) => checkout === folder).length + (runsHere(folder) ? 1 : 0);
  return Math.max(0, testersIn(folder).length - going); // A worker can still be at one whose hive test was killed.
}

/** What `read` finds, or null when it can't be read or told, such as the label of a repo's space, or where a routine's card goes. The panel looks again soon. */
function unlessGone<T>(read: () => T): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

function readWatch(repo: string): Watch {
  const running = watchOf(repo);
  const look = readLook(repo);
  // What an earlier watch found may have been put right since. Nothing has looked again.
  const now = running !== null && look !== null && look.at >= running.since;
  return {
    running: inMilliseconds(running),
    looked: look !== null && (now || running === null) ? look.at.getTime() : null,
    needs: now ? look.needs : [],
    ...didOrWhy(() => readDidOrThrow(repo)),
    start: [...HIVE, "watch"],
  };
}

/** What `read` gives of what a service did, the newest first, or why it can't be read, which leaves the rest of the service as it is. */
function didOrWhy(read: () => Did[]): { did: Did[]; didProblem: string | null } {
  try {
    return { did: shownDid(read()), didProblem: null };
  } catch (error) {
    return { did: [], didProblem: firstLine(whyOf(error)) };
  }
}

export interface Notifier {
  /** The process of the one that runs on this computer, and since when, in milliseconds since 1970, or null when none does. */
  running: Watch["running"];
  /** The command that starts one, and the folder to run it in. It is of the hive that the panel is linked from. */
  start: string[];
  folder: string;
}

/** This computer's notifier, whatever repo you are in, or why it can't be read, which leaves the repo's cards as they are. */
function readNotifier(): Notifier | { problem: string } {
  try {
    return { running: inMilliseconds(notifierOf()), start: [...HIVE, "notifier"], folder: homedir() };
  } catch (error) {
    return { problem: firstLine(plain((error as Error).message)) };
  }
}

export interface Remote {
  /** The process of the hive remote that runs on this computer, and since when, in milliseconds since 1970, or null when none does. */
  running: Watch["running"];
}

/** This computer's hive remote, whatever repo you are in, or why it can't be read, which leaves the repo's cards as they are. The panel starts none, so there is no command. */
function readRemote(): Remote | { problem: string } {
  try {
    return { running: inMilliseconds(remoteOf()) };
  } catch (error) {
    return { problem: firstLine(plain((error as Error).message)) };
  }
}

/** This computer's dispatcher, whatever repo you are in, or why it can't be read, which leaves the repo's cards as they are. */
function readDispatcher(): Dispatcher | { problem: string } {
  try {
    return { running: inMilliseconds(dispatcherOf()), ...didOrWhy(readDispatched), start: [...HIVE, "dispatcher"], folder: homedir() };
  } catch (error) {
    return { problem: firstLine(plain((error as Error).message)) };
  }
}

/** A process and since when it runs, as JSON can have it. */
function inMilliseconds(running: { pid: number; since: Date } | null): Watch["running"] {
  return running && { pid: running.pid, since: running.since.getTime() };
}

/** How the card in the worktree stands, or null when there is none, or it is only being started, or its worktree is being removed. When something fails, the card is stuck on that, or still works when a hive has it, or with `failsForNow`, it throws an error that isForNow says yes to. `log` is as logIn gives it, and `runs` as cardsOf has it. */
function look(repo: string, worktree: Worktree | OffBranch, log: Entry[] | null, watch: Watch["running"], { failsForNow = false, runs }: { failsForNow?: boolean; runs?: Runs } = {}): Card | null {
  const { folder, branch } = worktree;
  const name = path.basename(folder);
  // What isn't known yet when something can't be read stays as it is here, and the card is stuck on that, unless a hive has it.
  const card: Card = { id: null, title: name, name, folder, status: "Stuck", text: "", since: 0, started: null, steps: [], at: 0, factory: null, model: "", cost: null, pid: null, asks: null, link: null, issue: null, resume: null, answer: null, take: null, noTake: null, stop: null, follow: null, yours: false, had: null, said: null, clear: null, subagents: 0, tests: null, repo: null };
  // What a running card can be given, unless the human has its step. With no hive, it is an agent whose hive was killed: hive stop says how to end that, and hive follow says so too.
  const ways = { stop: { key: folder, command: [...HIVE, "stop"] }, follow: [...HIVE, "follow"] };
  const ask = failsForNow ? worksOnceStarted : works;
  let running = false;
  let theirs: ReturnType<typeof haveIt> = null;
  try {
    running = isLocked(folder); // Asked first, since a hive saves its run before it lets go of it.
    card.pid = runnerOf(folder);
    const subagents = readSubagents(folder); // Read once, so that the card's line says as many as its number does.
    card.subagents = subagents?.open.length ?? 0;
    const run = readRun(folder);
    if (run === null) {
      const cut = cutOffStart(repo, worktree, ask);
      return cut && { ...card, ...cut, since: statSync(path.join(folder, ".git")).mtimeMs };
    }
    runs?.set(folder, run);
    Object.assign(card, headOf(run.card), { issue: sourceOf(run.card)?.link ?? null, factory: run.from ?? run.factory, started: run.started === undefined ? null : Date.parse(run.started) });
    const lines = linesOf(run, log ?? []);
    const entries = stepsIn(lines);
    const entry = entries.at(-1);
    theirs = running ? haveIt(run) : null;
    card.since = theirs !== null ? theirs.since.getTime() : entry === undefined ? savedAt(folder).getTime() : Date.parse(entry.time);
    const costs = entries.flatMap(({ cost }) => cost ?? []);
    if (costs.length > 0) card.cost = costs.reduce((sum, cost) => sum + cost);

    const factory = factoryFor(run, { fetch: false }); // The panel reads this again and again, and a fetch can take minutes. The watch does it.
    const { next, gate, slices } = position(factory, run);
    // At a gate it still stands on the step that the gate is of, and one that is broken down ends there.
    const on = gate !== undefined || slices !== undefined ? run.handoffs.at(-1)!.step : next;
    // A step that a label leads to, at the start or inside a step, is left out of a card that didn't start there, hasn't been there and can't come there.
    const byLabel = [...factory.labelled, ...Object.values(factory.steps).flatMap(({ next }) => next.flatMap(({ labelled = [] }) => labelled))].map(({ step }) => step);
    const own = new Set([run.start ?? factory.first, on, ...run.handoffs.map(({ step }) => step)]);
    for (const name of own) {
      if (!Object.hasOwn(factory.steps, name)) continue; // The end, or a start that the factory has lost since.
      for (const { step } of nextOf(factory.steps[name]!, run)) own.add(step); // A set goes on to what is added on the way.
    }
    card.steps = Object.keys(factory.steps).filter((name) => name === factory.first || own.has(name) || !byLabel.includes(name));
    card.at = on === END ? card.steps.length : card.steps.indexOf(on);
    // The watch has the run while it clears a merged card away, so this comes before whether one is running.
    const merged = next === END || !running ? mergedStand(run, watch) : null;
    // One that has merged or was broken down stands on no step any more.
    if (merged === null && slices === undefined) card.model = factory.steps[on]?.model ?? "";
    const stand: Stand = merged ?? (running ? { status: "Working", ...doing(run, lines, next, slices !== undefined, subagents, theirs), ...(theirs === null ? ways : { yours: true }) } : whyStopped(factory, run, log && entries, { next, gate, slices }, watch, card.since));
    return { ...card, ...(branch === null && stand.status !== "Working" ? leftOff(stand, folder, ask) : stand) };
  } catch (error) {
    const made = statSync(path.join(folder, ".git"), { throwIfNoEntry: false });
    if (made === undefined) return null; // No git can be started in a folder that is gone either.
    if (failsForNow && isForNow(error)) throw error;
    // Its agent goes on all the same, whatever can't be read, such as its run or its factory, so it can be stopped and followed.
    const stand = running ? { status: "Working" as const, ...(theirs === null ? ways : { yours: true }) } : {};
    return { ...card, ...stand, since: card.since || made.mtimeMs, text: error instanceof FactoryError ? error.inOneLine : firstLine((error as Error).message) };
  }
}

/** How a card stands when its worktree is on no branch. One that has ended is stuck on that, since no watch looks at its pull request until it is back on its branch. `ask` is as offBranch takes it. */
function leftOff(stand: Stand, folder: string, ask: typeof works): Stand {
  const note = offBranch(folder, folder, ask);
  return ["No PR", "See PR", "On PR"].includes(stand.status) ? { status: "Stuck", text: note } : { ...stand, text: `${stand.text} (${note})` };
}

/** What the hive that has the card is at, whose lines of the log are `lines`, and how far its tests are, while hive runs them. `subagents` are those that its agent has open, or null when none is, and `theirs` is the step that the human has, as haveIt gives it. */
function doing(run: Run, lines: Entry[], step: string, slicing: boolean, subagents: OpenSubagents | null, theirs: ReturnType<typeof haveIt>): { text: string; tests: TestsOf | null } {
  const only = (text: string) => ({ text, tests: null });
  if (theirs !== null) return only(haveItText(theirs));
  // While a judge grades the step that is done, or the card, the next step hasn't started, and at the card's end there is none.
  const judge = judgeAtWork(run, lines);
  if (judge !== null) {
    const limit = readLimitWait(run.folder);
    return only(`${judge.who}${limit === null ? "" : `, waits for ${limitWaitText(limit)}`}`);
  }
  if (slicing) return only("its sub-issues are being made");
  if (step === END) return only(atEnd(run));
  const note = sentFor(run);
  const why = note === undefined ? "" : `, as its pull request ${note.problem}`;
  const also = subagents === null ? "" : ` · ${subagentsCount(subagents)}`;
  const tests = readTests(run.folder);
  if (tests === null) {
    const limit = readLimitWait(run.folder);
    if (limit !== null) return only(`${step}, waits for ${limitWaitText(limit)}${why}${also}`);
    return only(subagents === null ? `${step}${why}` : `${step}, ${subagentsText(subagents)}${why}`);
  }
  const count = countOf(run.folder);
  const said = saidOf(count);
  const start = `${step}, ${tests.doing}${why}`;
  const end = `${said === null || said.quiet === null ? "" : `, ${said.quiet}`}${also}`;
  const text = `${start}${said === null ? "" : `: ${said.count}`}${end}`;
  if (tests.doing.startsWith(TO_RUN)) return only(text);
  const { ended, failed, all, about } = count;
  return { text, tests: { ended, failed, all, about, line: `${start}${end}` } };
}

/** What a watch last saw of the card, or null when it has run since. `now` says whether the watch that runs now saw it. */
function seenOf(run: Run, watch: Watch["running"]) {
  const seen = readSeen(run.folder);
  if (seen === null || seen.handoffs !== run.handoffs.length) return null;
  return { ...seen, now: watch !== null && seen.at.getTime() >= watch.since };
}

/** How a card whose pull request has merged stands, or null when no watch has seen that. A merge is for good, so the word of an earlier watch counts too, but not why it kept the worktree. */
function mergedStand(run: Run, watch: Watch["running"]): Stand | null {
  const seen = seenOf(run, watch);
  if (seen?.pull !== "merged") return null;
  return { status: "Finished", text: seen.now ? seen.text : "merged, but its worktree is still there" };
}

/** How a card that has been through its steps stands, by what the watch that runs now saw of its pull request. */
function ended(run: Run, watch: Watch["running"]): Stand {
  const seen = seenOf(run, watch);
  if (!seen?.now) {
    const waits = waitsFor(run);
    if (waits !== null) {
      const [it, is] = waits.length === 1 ? ["it", "is"] : ["they", "are"];
      const why = watch === null ? `Only hive watch can say whether ${it} ${is} closed, and see to the card once ${it} ${is}.` : `hive watch hasn't looked at ${waits.length === 1 ? "it" : "them"} yet.`;
      return { status: "On PR", text: `waits for ${issuesShown(waits)}, before its failed check is seen to. ${why}` };
    }
    const why = watch === null ? "Only hive watch can say how its pull request stands." : "hive watch hasn't looked at its pull request yet.";
    return { status: "On PR", text: `ended after ${run.handoffs.at(-1)!.step}. ${why}` };
  }
  return { status: seen.pull === "none" ? "No PR" : seen.needsYou ? "See PR" : "On PR", text: seen.text, link: seen.url ?? null };
}

/** The key of what a card asks, whose worktree is `folder` and whose run began at `started`, once that has so many hand-offs, the last of them with so many answers. */
export const askKey = (folder: string, started: string | undefined, handoffs: number, answers: number): string => [folder, started, handoffs, answers].join(" ");

/** Why a card isn't running: it has reached the end, or it waits for the human. `entries` are the log's lines on its steps, or null when the log can't be read. */
function whyStopped(factory: Factory, run: Run, entries: Entry[] | null, { next, gate, slices }: ReturnType<typeof position>, watch: Watch["running"], since: number): Stand {
  const [last, entry] = [run.handoffs.at(-1), entries?.at(-1)];
  const key = [run.folder, run.started, run.handoffs.length, since].join(" ");
  const resume = { key, command: [...HIVE, "resume"], step: slices === undefined ? next : null };
  const answer = { key, command: [...HIVE, "answer"] };
  const said = last === undefined ? null : { step: last.step, text: last.text, session: last.session ?? null };
  const stuck = (text: string): Stand => ({ status: "Stuck", text, resume, answer, said });
  if (gate !== undefined) {
    const { step, text, needsHuman, answers, brief = null } = last!;
    const asks = { key: askKey(run.folder, run.started, run.handoffs.length, answers.length), brief, command: [...HIVE, "answer"] };
    if (needsHuman) return { status: "Asking", text: `${step} asks: ${firstLine(text)}`, asks: { ...asks, text, quick: "yes" } };
    const prompt = gate.when === undefined ? gate.prompt : `${gate.prompt}\nThis is asked when: ${gate.when}`;
    return { status: "Approve?", text: `after ${step}: ${gate.prompt}`, asks: { ...asks, text: `${text}\n\n${prompt}`, quick: "approve" } };
  }
  if (slices !== undefined && isFinished(slices)) return { ...stuck("broken down, but its worktree is still there"), answer: null }; // It has no step left to tell anything.
  if (slices !== undefined) return stuck("its breakdown into sub-issues isn't finished");
  if (next === END) return ended(run, watch);
  const atStep = (text: string): Stand => ({ ...stuck(text), ...takeOver(factory, run, entries, next, key), had: hadIt(run, factory.steps[next]!) });
  if (ranTooOften(run, next)) return atStep(`stopped, since ${next} has run ${MOST_TIMES} times with no word from you in between`);
  if (entry?.event === "crashed") {
    const text = entry.limit === undefined ? `${next} stopped: ${firstLine(entry.why!)}` : stoppedText(next, entry.why!);
    return { ...atStep(text), said: { step: next, text: entry.why!, session: entry.session ?? null } };
  }
  if (entry?.event === "killed") return atStep(`hive was killed during ${next}`);
  if (last?.next === null && !last.needsHuman && last.note === undefined) return atStep(`${last.step} failed: ${firstLine(last.text)}`);
  return atStep(`stopped before ${next} was done`);
}

/** What `hive take` can do with a card that is stuck at `step`, at the stop with this `key`: open the step's session, or why it can't. `entries` are as whyStopped has them. It has neither for a benchmark's trial, which hive take refuses whatever its session. */
function takeOver(factory: Factory, run: Run, entries: Entry[] | null, step: string, key: string): Pick<Stand, "take" | "noTake"> {
  if (run.trial !== undefined) return {};
  if (entries === null) return { noTake: "hive's log can't be read, so hive can't tell which session to open" };
  if (sessionToTake(factory, run, entries) === null) return { noTake: `${step} would start a new session, so there is none to open` };
  return { take: { key, command: [...HIVE, "take"] } };
}

function firstLine(text: string): string {
  return text.split("\n")[0]!;
}

/** The version of this hive, whatever repo you are in. */
export function hiveVersion(): string {
  const file = path.join(import.meta.dirname, "../../package.json");
  return (JSON.parse(readFileSync(file, "utf8")) as { version: string }).version;
}

/**
 * All that the panel draws of the folders, which cardsOf says how to give: what cardsOf gives, the routines there, this computer's dispatcher, notifier and hive remote, the version of this hive, as `dev` the dev instances, as devOf gives them, and as `about` what a chat is told of the space, or null when it is told nothing.
 * `about` is right only for one folder, as the panel gives it before a chat. With several, `repo` and `space` can be of different ones, and it would still call that repo the space's.
 */
export async function overviewOf(folders: string[]) {
  const read = cardsOf(folders);
  return { ...read, routines: await routinesHere(read), ...aboutHive(), dev: devOf(read), about: aboutSpace(read) };
}

/** The dev instances of a repo, or why they can't be read. */
interface RepoDev extends DevRead {
  /** The name of the repo in its space, when that has several or git can't open the one it has, or else null. */
  repo: string | null;
  /** Its main folder, which its instances run in, or null when git can't open the repo. */
  folder: string | null;
}

/** The dev instances of what cardsOf `read`: those of its one repo, or of each repo of a space with several, by name, also of one that git can't open, which has only why. Null with no repo. */
function devOf({ repo, repos, unread, space, reposIn }: Pick<ReturnType<typeof cardsOf>, "repo" | "repos" | "unread" | "space" | "reposIn">): RepoDev[] | null {
  if (repo !== null && unread.length === 0) return [{ repo: null, folder: repo, ...readDev(repo) }];
  // Of several that the space links to, git can open only one, and then that is the `repo`.
  const opened = repos ?? (repo === null ? [] : [{ name: reposIn[space!]?.[0] ?? path.basename(repo), folder: repo }]);
  // The others in `unread` are repos that git opens, whose cards can't be read.
  const shut = unread.filter(({ name }) => !opened.some((one) => one.name === name));
  if (opened.length + shut.length === 0) return null;
  return [
    ...opened.map(({ name, folder }): RepoDev => ({ repo: name, folder, ...readDev(folder) })),
    ...shut.map(({ name, why }): RepoDev => ({ repo: name, folder: null, instances: [], problem: why })),
  ].sort((a, b) => (a.repo! < b.repo! ? -1 : 1));
}

/** What is of no repo: this computer's dispatcher, notifier and hive remote, and the version of this hive. */
export function aboutHive() {
  return { dispatcher: readDispatcher(), notifier: readNotifier(), remote: readRemote(), version: hiveVersion() };
}
