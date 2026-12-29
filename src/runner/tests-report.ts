// Keeps the tests in a checkout to one hive at a time, or notes each hive that
// runs them in a routine's, and keeps what they report as they end, in files
// inside git's own folder.

import { readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { read, save } from "../files.ts";
import { fileOf } from "../git/git.ts";
import { heldBy, isHeld, lock } from "../lock.ts";

/** Keeps the tests in `checkout` to this process, as lockRun does its run. */
export function lockTests(checkout: string): (() => void) | null {
  return lock(fileOf(checkout, TESTS_LOCK), TESTING);
}

/** Whether a hive that is still going has locked the tests in `checkout`. In a routine's, it runs them here, with no dispatcher, or waits for its turn to. */
function isTesting(checkout: string): boolean {
  return isHeld(fileOf(checkout, TESTS_LOCK), TESTING);
}

/** Notes whether this process, which has locked the tests in `checkout`, waits for its turn on this computer. It is apart from what noteTests notes, which another run of a routine's checkout can write over meanwhile. */
export function noteWait(checkout: string, waits: boolean): void {
  const file = fileOf(checkout, TESTS_WAIT);
  if (waits) save(file, String(process.pid));
  else rmSync(file, { force: true });
}

/** Whether a hive has locked the tests in `checkout`, as isTesting says, and doesn't wait for its turn. A note that a hive left as it was killed is of another process, so it doesn't count. */
export function runsHere(checkout: string): boolean {
  const by = heldBy(fileOf(checkout, TESTS_LOCK), TESTING);
  return by !== null && read(fileOf(checkout, TESTS_WAIT)) !== String(by);
}

/** Notes that this process has a run of the tests in a routine's checkout, which can have several at once, until the function it gives back is called. It keeps no other run from going on. */
export function noteTester(checkout: string): () => void {
  return lock(fileOf(checkout, `hive-tests-${process.pid}.lock`), TESTING) ?? (() => {}); // No other process has that name for its lock.
}

/** Each hive that has a run of the tests in a routine's checkout, by its process, whether the run goes on or waits. */
export function testersIn(checkout: string): number[] {
  const folder = path.dirname(fileOf(checkout, TESTS_LOCK));
  const locks = readdirSync(folder).filter((name) => /^hive-tests-\d+\.lock$/.test(name));
  return locks.flatMap((name) => heldBy(path.join(folder, name), TESTING) ?? []);
}

/** Has only this process keep a run of the tests of a routine's checkout, until the function it gives back is called. Gives null while another does. */
export function lockKeeping(checkout: string): (() => void) | null {
  return lock(fileOf(checkout, KEEPING_LOCK), "a run of the tests is being kept in this checkout");
}

/** What hive notes as a run starts, and while it waits for its turn, or how that starts, as in `waiting to run the tests, 2nd in line`. */
export const TO_RUN = "waiting to run the tests";

/** Notes what hive does with the tests in `checkout`, which it has locked, such as `running the tests on mini`, and which areas of them run, or none when they all do. None have ended yet. */
export function noteTests(checkout: string, doing: string, areas: string[] = []): void {
  reportTests(checkout, { passed: 0, failed: 0 });
  save(fileOf(checkout, TESTS_NOTE), [doing, ...areas].join("\n"));
}

/** What hive does with the tests in `checkout`, which areas of them run, as in noteTests, and since when, or null when it isn't at them. */
export function readTests(checkout: string): { doing: string; areas: string[]; since: Date } | null {
  if (!isTesting(checkout)) return null;
  const file = fileOf(checkout, TESTS_NOTE);
  const since = statSync(file, { throwIfNoEntry: false })?.mtime;
  if (since === undefined) return null;
  const [doing = "", ...areas] = readFileSync(file, "utf8").split("\n");
  return { doing, areas, since };
}

/** The file where the tests that run in `checkout` can add a line such as `total 185` before the first one ends, and one as each ends, which starts with `passed` or `failed`. Below `failed <name>`, lines indented by two spaces can say more of that test: its file, then its error. They can also add `started <file>` and `ended <file>` as each test file does so, which only overdue.sh reads. */
export function testsReport(checkout: string): string {
  return fileOf(checkout, TESTS_REPORT);
}

/** Has the report say how many tests have ended, and how many there are in all when that is known, when they can't add to it themselves. */
export function reportTests(checkout: string, { passed, failed, total = 0 }: { passed: number; failed: number; total?: number }): void {
  save(testsReport(checkout), (total > 0 ? `total ${total}\n` : "") + "passed\n".repeat(passed) + "failed\n".repeat(failed));
}

/** How many tests have ended in `checkout` by their report, how many of those failed, when the last one ended, and how many there are in all, or null when it doesn't say. `last` is when the report last changed, which it also does as a test file starts or ends. */
export function countTests(checkout: string): { ended: number; failed: number; last: Date; total: number | null } {
  const file = testsReport(checkout);
  const report = read(file);
  if (report === null) return { ended: 0, failed: 0, last: new Date(), total: null };
  const lines = report.split("\n");
  const failed = lines.filter((line) => line.startsWith("failed")).length;
  const total = lines.reduce((sum, line) => sum + Number(/^total (\d+)$/.exec(line)?.[1] ?? 0), 0); // Each test runner may add its own.
  return { ended: failed + lines.filter((line) => line.startsWith("passed")).length, failed, last: statSync(file).mtime, total: total || null };
}

/** The report of the tests in `checkout`, or nothing when there is none. */
export function readReport(checkout: string): string {
  return read(testsReport(checkout)) ?? "";
}

/** The tests that failed by the text of their report, in the order they ended, each with what the lines below it say, which may be nothing. One that it doesn't name is left out. */
export function failedTests(report: string): { name: string; about: string }[] {
  const failed: { name: string; about: string[] }[] = [];
  let last: string[] | undefined; // What is said of the test that the line above is of, when that one is in `failed`.
  for (const line of report.split("\n")) {
    if (line.startsWith("  ")) last?.push(line.slice(2));
    else {
      const name = line.startsWith("failed ") ? line.slice("failed ".length).trim() : "";
      last = name === "" ? undefined : [];
      if (last !== undefined) failed.push({ name, about: last });
    }
  }
  return failed.map(({ name, about }) => ({ name, about: about.join("\n") }));
}

/** What is so while the lock is held. */
const TESTING = "the tests are running in this checkout";

const TESTS_LOCK = "hive-tests.lock";
const TESTS_WAIT = "hive-tests-wait.txt";
const KEEPING_LOCK = "hive-routine-runs.lock";
const TESTS_NOTE = "hive-tests.txt";
const TESTS_REPORT = "hive-tests-report.txt";
