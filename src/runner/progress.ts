// Says how far the tests that run in a checkout have got, for the watch and
// the Herdr panel to show. hive knows it only when the repo's tests report it.

import { testsBefore } from "../card/log.ts";
import type { Tally } from "./reach.ts";
import { countTests, readTests } from "./tests-report.ts";

/** How long no test has to have ended for it to be worth saying, in milliseconds. It may be a slow test, or one that hangs. */
const QUIET = 60_000;

/**
 * How many of the tests that run in `checkout` have ended and failed, when the
 * last one ended, and how many there are. When they don't report that, it is
 * about as many as the last run that passed had. It is null when there was no
 * such run, when more have ended than that, or when only some areas run.
 * `tally` is what the dispatcher says of one run, for a checkout that can have
 * several at once. It goes before the checkout's own report, which then only says
 * when the last test ended.
 */
export function countOf(checkout: string, tally?: Tally): { ended: number; failed: number; last: Date; all: number | null; about: boolean } {
  const { total, ...count } = { ...countTests(checkout), ...tally };
  const all = total ?? (readTests(checkout)?.areas.length ? undefined : testsBefore(checkout));
  return { ...count, all: all === undefined || all < count.ended ? null : all, about: total === null };
}

/** What is said of what countOf gives: its `count`, such as `143 of 185, 1 failed`, and as `quiet`, such as `none since 14:12`, that no test has ended for a while, or null when one has. It is null when none has ended yet, or the tests don't report it. */
export function saidOf({ ended, failed, last, all, about }: ReturnType<typeof countOf>): { count: string; quiet: string | null } | null {
  if (ended === 0) return null;
  const count = all === null ? `${ended} so far` : `${ended} of ${about ? "about " : ""}${all}`;
  const isQuiet = Date.now() - last.getTime() >= QUIET;
  return { count: failed > 0 ? `${count}, ${failed} failed` : count, quiet: isQuiet ? `none since ${last.toTimeString().slice(0, 5)}` : null };
}

/** All of that in one, such as `143 of 185, 1 failed, none since 14:12`, or null as there. */
export function progressOf(checkout: string): string | null {
  const said = saidOf(countOf(checkout));
  return said === null ? null : `${said.count}${said.quiet === null ? "" : `, ${said.quiet}`}`;
}
