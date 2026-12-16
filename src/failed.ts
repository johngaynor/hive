// What a run of the tests that failed ends with: a short part that names the
// tests that did, so that no one has to look for them in all that was printed.

import { stripVTControlCharacters } from "node:util";
import { plain } from "./plain.ts";
import { countTests, failedTests } from "./store.ts";

/** How long the part is at most, in characters, but for its last line. */
const PART = 4900;

/** How long a test's name is at most there, and what is said of the test below it. One test always fits in the part, even with each character on a line of its own. */
const NAME = 300;
const ABOUT = 800;

/**
 * The most that an agent is given of a run that failed, in characters. When a
 * command fails, Claude Code shows up to 10,000 whole, and of more only some of
 * the first 30,000. What hive says before the tests run counts too.
 */
const FOR_AGENT = 9500;

/** The part for the run that has just failed in `checkout`, or nothing when its report names no test that failed. */
export function failedPart(checkout: string): string {
  const tests = failedTests(checkout);
  if (tests.length === 0) return "";
  let part = "\nThe tests that failed:\n";
  let shown = 0;
  for (const { name, about } of tests) {
    const lines = about === "" ? [] : cut(about, ABOUT).split("\n").map((line) => (line.trim() === "" ? "" : `    ${line}`));
    const text = `${[`  ${cut(name, NAME)}`, ...lines].join("\n")}\n`;
    if (part.length + text.length > PART) break;
    part += text;
    shown++;
  }
  const more = countTests(checkout).failed - shown;
  return more > 0 ? `${part}And ${more} more failed.\n` : part;
}

/** What an agent is given of a run that failed: all that it printed and then `part`, less the middle of what it printed when that is too long. */
export function forAgent(printed: string, part: string): string {
  if (printed.length + part.length <= FOR_AGENT) return printed + part;
  const leftOut = (count: number) => `\n\n… hive left out ${count} characters here …\n\n`;
  const room = FOR_AGENT - part.length - leftOut(printed.length).length;
  const start = Math.floor(room / 4); // What went wrong is mostly said at the end.
  return printed.slice(0, start) + leftOut(printed.length - room) + printed.slice(start - room) + part;
}

/** The text safe to print and with no colours, cut to `most` characters. */
function cut(text: string, most: number): string {
  const safe = plain(stripVTControlCharacters(text)).trimEnd();
  return safe.length <= most ? safe : `${safe.slice(0, most - 1)}…`;
}
