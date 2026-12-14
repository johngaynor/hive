// Says how far the tests that run in a checkout have got, for the watch and
// the Herdr panel to show. hive knows it only when the repo's tests report it.

import { testsBefore } from "./log.ts";
import { countTests } from "./store.ts";

/** How long no test has to have ended for it to be worth saying, in milliseconds. It may be a slow test, or one that hangs. */
const QUIET = 60_000;

/** Such as `143 of about 185, 1 failed, none since 14:12`, or null when none has ended yet, or the tests don't report it. */
export function progressOf(checkout: string): string | null {
  const { ended, failed, last } = countTests(checkout);
  if (ended === 0) return null;
  const all = testsBefore(checkout);
  const parts = [all === undefined || all < ended ? `${ended} so far` : `${ended} of about ${all}`];
  if (failed > 0) parts.push(`${failed} failed`);
  if (Date.now() - last.getTime() >= QUIET) parts.push(`none since ${last.toTimeString().slice(0, 5)}`);
  return parts.join(", ");
}
