// What the view Routines says of each routine that ended, as cards.ts gives them,
// and of the report of one that left one. It imports nothing of Herdr's, so that
// the tests can run it.
import { whenOf } from "./watching.js";

/**
 * A routine's row: when it ended, how its runs of the tests did, and what is
 * said below that, with whether it is a fault. `link` is that of the issue that
 * its card is in, or null when it is in none. One with `how` left no report.
 *
 * @param {Record<string, any>} routine
 * @param {number} now
 */
export function endedLine(routine, now) {
  if (routine.how !== undefined) return cutLine(routine, now);
  const { time, passed, failed, problem, card } = routine;
  const counts = passed + failed === 0 ? "no test runs" : `${passed} passed, ${failed} failed`;
  const { text, fault = false } = problem === null ? becameOf(card) : { text: problem, fault: true };
  return { when: whenOf(time, now), counts, text, fault, link: card?.issue?.link ?? null };
}

/** The row of a routine that left no report. One with no time for its end says since when it ran, and not where the others say when they ended. */
function cutLine({ how, began, time, runs, why }, now) {
  const counts = runs === null ? "" : `${runs} ${runs === 1 ? "run" : "runs"} ended`;
  const text = how === "failed" ? `Failed, with no report: ${why}` : `${how === "stopped" ? "Stopped" : "Killed"}, so there is no report.`;
  const since = time === null ? ` It ran since ${whenOf(began, now)}, and hive couldn't note when it ended.` : "";
  return { when: time === null ? "" : whenOf(time, now), counts, text: `${text}${since}`, fault: how !== "stopped", link: null };
}

/** What became of a routine's card. */
function becameOf(card) {
  if (card === null) return { text: "hive hasn't said what became of its card." };
  const { what, issue, why } = card;
  if (what === "none") return { text: "There was no card to make." };
  if (what === "printed") return { text: "Its card was only printed, since hive.yaml names no place for it." };
  if (what === "failed") return { text: `hive couldn't put its card in an issue: ${why}`, fault: true };
  const name = `${issue.name} ${issue.title}`;
  if (what === "added") return { text: `hive added its card to an open issue, as a comment: ${name}` };
  return why === undefined ? { text: `hive made its card an issue: ${name}` } : { text: `hive made its card an issue, ${name}, but couldn't start it: ${why}`, fault: true };
}

/** What shows of a report, given how `cat` of its file ended: its whole text, or else a note on why there is none, with whether that is a fault. */
export function reportOf({ code, stdout, stderr }) {
  if (code === 0) return { text: stdout };
  if (stderr.includes("No such file")) return { note: "The report is gone, since it was deleted.", fault: false };
  return { note: `Couldn't read the report: ${stderr.trim() || `cat ended with ${code}`}`, fault: true };
}
