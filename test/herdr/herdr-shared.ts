// What the tests of the panel's reader, in herdr.test.ts for one repo and in
// herdr-space.test.ts for the folder of a space, share: a card, a routine and
// what breaks one, and what cards.ts prints. It calls no test(), since
// test/count.ts loads it only once.

import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import type { Dispatcher, Notifier, Remote } from "../../src/card/overview.ts";
import type { WorkerState } from "../../src/runner/reach.ts";
import { readOwnRoutine } from "../../src/routine/routine.ts";
import type { RoutineFrom } from "../../src/routine/source.ts";
import type { Handoff } from "../../src/card/run-types.ts";
import { fileOf } from "../../src/git/git.ts";
import { agentNote, saveRun } from "../../src/card/run-file.ts";
import { lockRoutine, noteRoutine } from "../../src/routine/routine-note.ts";
import { makeThrowaway, makeWorktree, throwawayOf } from "../../src/git/worktree.ts";
import { ROUTINES, shippedRoutine } from "../factory/shipped-shared.ts";
import { commands, newRun } from "../fake-claude.ts";

export const handoff = (step: string, next: string | null, more: Partial<Handoff> = {}): Handoff => ({ step, text: `What ${step} said.\nMore.`, next, session: "main", answers: [], ...more });

/** A card in a worktree of its own that has got as far as `handoffs`. */
export function cardAt(checkout: string, name: string, handoffs: Handoff[]) {
  const { folder } = makeWorktree(checkout, name);
  const run = { ...newRun(name, folder), handoffs };
  saveRun(run);
  return { folder, run };
}

/** What cards.ts prints when it is given these folders. */
export const printed = <Read = object>(...folders: string[]) => JSON.parse(execFileSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/cards.ts"), ...folders], { encoding: "utf8" })) as Read & { dispatcher: Dispatcher; notifier: Notifier; remote: Remote; about: string | null };

/** A line of the record of routines as one ends. */
export const ends = (id: string, more: object = {}) => `${JSON.stringify({ time: "2026-01-05T13:40:00.000Z", id, name: "flaky-tests", passed: 7, failed: 3, problem: null, ...more })}\n`;
export const HUNDRED = Array.from({ length: 101 }, (_, i) => `r${i}`);

/** The checkout of a routine in the repo, as runRoutine makes it, with no hive that does it yet. */
export function routineAt(checkout: string, name: string): string {
  const folder = throwawayOf(checkout, name);
  makeThrowaway(checkout, folder, "HEAD");
  noteRoutine(folder, { name: "flaky-tests", kept: path.dirname(folder) });
  return folder;
}

/** Has a process of its own hold the lock that `name` gives for it in `folder`. */
export function holding(t: TestContext, folder: string, name: (pid: number) => string) {
  const holder = spawn("sleep", ["60"]);
  t.after(() => holder.kill());
  agentNote(folder)(holder.pid!); // The only lock that can be made for another process.
  renameSync(fileOf(folder, "hive-agent.lock"), fileOf(folder, name(holder.pid!)));
  return holder;
}

/** The routines of the factory that a clonedRepo's space extends, and that hive's own does, as routinesToStart gives them. */
export const CAN = Object.keys(ROUTINES).map((name) => readOwnRoutine(shippedRoutine(name))).map(({ name, description, step }) => ({ name, description, card: step.card !== "" }));
/** The same as the panel reads them for a clonedRepo in its space, and the command that starts one. */
export const CAN_HERE = CAN.map((routine) => ({ ...routine, from: { what: "import", repo: "acme/parts" } as RoutineFrom }));
export const DO = ["node", path.join(import.meta.dirname, "../../src/cli.ts"), "do"];

export const worker = (name: string, checkout: string | null): WorkerState => ({ name, state: checkout === null ? "idle" : "busy", why: null, since: 5, checkout });

/** Writes the record of the routines of the repo whose main folder is `checkout`. */
export const record = (checkout: string, lines: string) => writeFileSync(path.join(checkout, ".git/hive-routines.jsonl"), lines);

/** Puts a folder where `file` is, or would be, so that it can't be read. */
export function folderAt(file: string): void {
  rmSync(file, { force: true });
  mkdirSync(file);
}

/** Has a routine run in the repo, in a process of this one's id, and gives back its checkout. */
export function runsIn(t: TestContext, checkout: string, name = "flaky-tests-1"): string {
  const folder = routineAt(checkout, name);
  t.after(lockRoutine(folder));
  return folder;
}

/** Has ps fail for this process alone. */
function failPs(t: TestContext): void {
  const { PATH } = process.env;
  commands(t, { ps: `case "$*" in *"-p ${process.pid}") echo 'It is broken.' >&2; exit 1 ;; esac\nPATH="${PATH}" exec ps "$@"` });
}

export const recordOf = (checkout: string) => path.join(checkout, ".git/hive-routines.jsonl");
const PS_FAILS = /^Couldn't tell whether .*, since ps failed: It is broken\.$/;

/** Has no one open the checkout, until the function it gives back is called, as the test's folder couldn't be cleared away otherwise. */
export function closed(folder: string): () => void {
  chmodSync(folder, 0o000);
  return () => chmodSync(folder, 0o755);
}

/** Puts something in a repo that can't be read, given its main folder, and gives back what is to be undone, if anything. */
export type Breaks = (t: TestContext, checkout: string, space: string) => void | (() => void);

/** Each row is what is so of a repo of which a routine can't be read, how its why starts, and whether the routine that ended there can still be read. Its other routines can. */
export const BROKEN: [what: string, make: Breaks, why: RegExp, record: boolean][] = [
  ["whose record of routines can't be read", (_, api) => folderAt(recordOf(api)), /^EISDIR: /, false],
  ["with a routine whose checkout can't be opened", (t, api) => closed(runsIn(t, api)), /^EACCES: /, true],
  ["with a routine whose note can't be read", (t, api) => folderAt(fileOf(runsIn(t, api), "hive-routine.txt")), /^EISDIR: /, true],
  [
    "with two routines whose notes are damaged",
    (t, api) => ["flaky-tests-1", "flaky-tests-2"].forEach((name) => writeFileSync(fileOf(runsIn(t, api, name), "hive-routine.txt"), "{")),
    /JSON/,
    true,
  ],
  [
    "with a routine whose note is damaged, and then a record that can't be read",
    (t, api) => {
      writeFileSync(fileOf(runsIn(t, api), "hive-routine.txt"), "{");
      folderAt(recordOf(api));
    },
    /JSON/,
    false,
  ],
  ["with a routine whose lock can't be read", (_, api) => folderAt(fileOf(routineAt(api, "flaky-tests-1"), "hive-routine.lock")), /^EISDIR: /, true],
  [
    "with a routine that ps can't look for",
    (t, api) => {
      runsIn(t, api);
      failPs(t);
    },
    PS_FAILS,
    true,
  ],
  [
    "with a routine that has no line for its end, and whose hive ps can't look for",
    (t, api) => {
      appendFileSync(recordOf(api), `${JSON.stringify({ time: "2026-01-05T09:00:00.000Z", id: "cut", name: "flaky-tests", by: `${process.pid} Thu Jan  1 00:00:00 2026` })}\n`);
      failPs(t);
    },
    PS_FAILS,
    true,
  ],
  ["with a routine that runs, whose runs of the tests can't be read", (t, api) => folderAt(fileOf(runsIn(t, api), "hive-routine-runs.json")), /^EISDIR: /, true],
  ["with a routine that runs, whose list of its runs of the tests is damaged", (t, api) => writeFileSync(fileOf(runsIn(t, api), "hive-routine-runs.json"), "{"), /JSON/, true],
  ["with a routine that runs, whose lock of the tests can't be read", (t, api) => folderAt(fileOf(runsIn(t, api), "hive-tests.lock")), /^EISDIR: /, true],
  [
    "with a routine that runs, whose note that a run of the tests waits can't be read",
    (t, api) => {
      const folder = runsIn(t, api);
      holding(t, folder, () => "hive-tests.lock"); // The note is read only while a hive has this lock.
      folderAt(fileOf(folder, "hive-tests-wait.txt"));
    },
    /^EISDIR: /,
    true,
  ],
  ["with a routine that runs, whose lock of one run of the tests can't be read", (t, api) => folderAt(fileOf(runsIn(t, api), "hive-tests-1.lock")), /^EISDIR: /, true],
];
