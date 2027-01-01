// What the tool list_routines of hive remote gives: the routines that run in every
// space, or in one, and those that ended last. Each field is picked by itself here
// too, since the record of a repo's routines also has files and process ids.
//
// Both are told from that record, and not from a routine's checkout, which is there
// only some time after the routine begins, and for a moment after its report. It
// changes nothing.

import { saidBy } from "../error.ts";
import { worktreesOf } from "../git/worktree.ts";
import { orderedAt, readReport, readRoutines } from "../routine/ended.ts";
import type { EndedRoutine, RunningRoutine } from "../routine/ended.ts";
import { readRepos } from "./repos.ts";
import type { Names, Unread } from "./repos.ts";
import { reason, shown } from "./texts.ts";
import type { Hidden } from "./texts.ts";

/** How many of those that ended are given of each repo, the newest ones. */
const MOST_ENDED = 10;

/** A routine, as the tool gives it. */
interface ListedRoutine {
  space: string;
  repo: string;
  /** Its name. */
  routine: string;
  /** In UTC, or null when that wasn't noted. */
  started: string | null;
  /** In UTC, or null while it runs, or when its hive was killed with no chance to note that. */
  ended: string | null;
  how: "running" | "reported" | "stopped" | "killed" | "failed";
  /** What it reported, or null when it left no report, or that was deleted or can't be read. */
  report: string | null;
  /** The name of the issue that its card was made, or was added to, or null when there is none. */
  card: string | null;
}

/** A routine that ended, when it began, and the whole text of its report, if that could be read. */
interface FoundEnded extends Names {
  routine: EndedRoutine;
  began: string | null;
  report: string | null;
}

/** The routines of all spaces, or of the one that is called `asked` when it is given, those that run first and then those that ended, each the newest first, and what couldn't be read. Throws as readRepos does. */
export function listRoutines(asked?: unknown): { routines: ListedRoutine[]; unread: Unread[] } {
  const running: (Names & RunningRoutine)[] = [];
  const ended: FoundEnded[] = [];
  /** The main folder of each repo that was read, since one link can lead to it and another to a worktree of it. */
  const seen = new Set<string>();
  const { unread, hidden } = readRepos(asked, (main, names, miss) => {
    const { repo } = worktreesOf(main);
    if (seen.has(repo)) return;
    seen.add(repo);
    const errors: unknown[] = [];
    const missed = (error: unknown) => void errors.push(error);
    const its = readRoutines(main, missed);
    running.push(...its.running.map((one) => ({ ...names, ...one })));
    ended.push(...its.ended.slice(0, MOST_ENDED).map((one) => ({ ...names, ...one, report: reportOf(one.routine, missed) })));
    if (errors.length > 0) miss(saidBy(errors[0])); // One says enough of the repo.
  });
  running.sort((a, b) => Date.parse(b.began) - Date.parse(a.began));
  ended.sort((a, b) => orderedAt(b.routine) - orderedAt(a.routine));
  const named = ({ space, repo }: Names, name: string) => ({ space: shown(space, hidden), repo: shown(repo, hidden), routine: shown(name, hidden) });
  return {
    routines: [
      ...running.map((one): ListedRoutine => ({ ...named(one, one.name), started: inUtc(one.began), ended: null, how: "running", report: null, card: null })),
      ...ended.map((one): ListedRoutine => ({
        ...named(one, one.routine.name),
        started: inUtc(one.began),
        ended: inUtc(one.routine.time),
        how: one.routine.how ?? "reported",
        report: shownReport(one, hidden),
        card: cardOf(one.routine, hidden),
      })),
    ],
    unread,
  };
}

/** The text of the routine's report, or null when it has none. `missed` is told why when it can't be read. */
function reportOf(routine: EndedRoutine, missed: (error: unknown) => void): string | null {
  if (routine.how !== undefined) return null;
  try {
    return readReport(routine);
  } catch (error) {
    missed(error);
    return null;
  }
}

/** The report, fit to give. Why the agent gave none is at its end, of which only the first sentence is given, since the rest may name a command to run on this computer. When it isn't there, as in a report that was changed since, that sentence is all. */
function shownReport({ routine, report }: FoundEnded, hidden: Hidden): string | null {
  if (report === null) return null;
  const text = report.trim();
  const problem = routine.how === undefined ? (routine.problem?.trim() ?? null) : null;
  if (problem === null) return shown(text, hidden);
  const counts = text.endsWith(problem) ? text.slice(0, text.length - problem.length) : "";
  return shown(`${counts}${reason(problem, hidden)}`, hidden);
}

/** The name of the issue that the routine's card is in, or null when it is in none. */
function cardOf(routine: EndedRoutine, hidden: Hidden): string | null {
  const card = routine.how === undefined ? routine.card : null;
  return card?.what === "made" || card?.what === "added" ? shown(card.issue.name, hidden) : null;
}

/** A time of the record in the one form of UTC, since a line counts with any text that is a time. */
function inUtc(time: string | null): string | null {
  return time === null ? null : new Date(time).toISOString();
}
