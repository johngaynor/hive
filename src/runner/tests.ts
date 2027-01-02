// Runs a repo's tests, here or through the dispatcher. Every run that an agent
// makes comes through here, and nothing else in hive knows how the tests run, or
// chooses where, but for the dispatcher and its workers, which run the ones that
// are handed in from here.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import type { ChildProcess, SpawnSyncReturns } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { closeSync, existsSync, fstatSync, ftruncateSync, lstatSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync, writeSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import type { Readable } from "node:stream";
import { finished } from "node:stream/promises";
import { setTimeout } from "node:timers/promises";
import { headOf } from "../card/card.ts";
import { fileFlaky } from "../card/flaky.ts";
import { HIVE } from "../git/code.ts";
import { countUse, secondsBefore, unevenBefore } from "./compute.ts";
import type { Use } from "./compute.ts";
import { HiveError, saidBy } from "../error.ts";
import { factoryFor } from "../card/run-factory.ts";
import { escapeReader } from "./escapes.ts";
import { failedPart, forAgent } from "./failed.ts";
import { noteInUse } from "./in-use.ts";
import { hidden } from "../agent/hidden.ts";
import { withoutHooksEntry } from "../agent/hooks.ts";
import { keylessEnv } from "../agent/keys.ts";
import { endedIn, logTests } from "../card/log.ts";
import type { Tested } from "../card/log.ts";
import { markReader } from "./marks.ts";
import type { Counts, Marks } from "./marks.ts";
import { codeOf, collector, keepPictures, readPictures, removePictures, startOf } from "./pictures.ts";
import type { Of, Pictures } from "./pictures.ts";
import { nth, plain, quoted } from "../plain.ts";
import { AREA, AREAS, NOT_RUN, PACKAGES, PICTURES, PINNED, SHARDS, WITHOUT, ask as askDispatcher, dispatcherHere, linesFrom, ownName, ownNameOrOwn } from "./reach.ts";
import type { Dispatcher, Line } from "./reach.ts";
import { position } from "../card/position.ts";
import { readFigures } from "./figures.ts";
import type { Level, Shards } from "./figures.ts";
import { levelNow } from "./level.ts";
import { RUNS_FOLDER, howEnded, keepRun, outputOf, whenFree } from "./runs.ts";
import { openOwn } from "../files.ts";
import { fileOf, git, gitRaw } from "../git/git.ts";
import { settingsAgentsCanWrite } from "../git/open-settings.ts";
import { routineIn } from "../routine/routine-note.ts";
import type { RoutineNote } from "../routine/routine-note.ts";
import { isLocked, readRun } from "../card/run-file.ts";
import { readTestRules } from "../repo/commands.ts";
import { standsHere } from "./stands.ts";
import type { Stand, Stands } from "./stands.ts";
import { TO_RUN, countTests, lockTests, noteTester, noteTests, noteWait, readReport, reportTests, testsReport } from "./tests-report.ts";
import { TIMES, inArea, readTimes } from "./times.ts";
import { takeTurn } from "./turn.ts";

const STOPS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** It never asks for a password, since no one may be there. It gives up on a machine it can't reach, and on a lost connection after 5 minutes. */
const SSH = ["-T", ...["BatchMode=yes", "ConnectTimeout=10", "ServerAliveInterval=30", "ServerAliveCountMax=10"].map((option) => `-o${option}`)];

/** How often a run that waits looks whether it can go on, in milliseconds. */
const LOOK = 1000;

/** What is said of a run that the dispatcher has no worker free for. */
const WAITING = "Waiting for this run's turn.";

/** How many seconds of tests each shard of a run is to have, by how long the tests took before, or by an estimate of it. docs/tests.md names it too. */
const SECONDS_A_SHARD = 100;

/** The file in git's own folder that has what the tests print while an agent's run goes on. */
const OUTPUT = "hive-tests-output.txt";

/**
 * Runs just test with the areas it is given, then says on 3 how much processor time that took, which only
 * the process that waited for it can ask. It stays when Ctrl-C reaches it and
 * the tests, until they have ended, and starts none after that. With no just,
 * it says nothing.
 */
const MEASURED = `stopped=
trap stopped=yes INT TERM HUP
command -v just > /dev/null || exit 127
[ -n "$stopped" ] || just test "$@" 3>&-
code=$?
times >&3
exit $code`;

/**
 * Runs all the tests of `checkout`, with their output as it comes, or once they
 * have ended when an agent runs them, and gives back the exit code. After a run
 * that failed, the tests that did come last. While a dispatcher runs on this
 * computer, they go through that, and as shards, as testInParts says, when the
 * test-shards in the repo's hive.yaml on origin's default branch is true or a
 * number, they took long enough before, or are estimated to, as shardsWanted says, and 2 or more machines
 * could take them, also ones that the dispatcher may still rent, as shardsNow says. A number that is set as the
 * shards of the rent level that holds is the most that they go as, and while those are off, they go as one, as neverSplit says. Each area of the
 * run that test-on there pins goes as a run of its own, only to the machine that it is pinned to, and the rest leaves it out, as
 * partsOf says. Each of these runs takes along the packages that test-packages there names, for a rented machine to install. Otherwise they run here, one run of all the tests at a time, on a Mac in
 * hive's sandbox, as on a worker, and in the checkout of hive that runs this
 * not at all. Where there is no sandbox-exec, they run here only once the owner has let them, as sandboxed says. However long a run takes, it goes on while its tests report, since
 * a busy machine can make any run a long one. It is ended, as failed, when no test has reported for 5
 * minutes, or when it hasn't ended a minute after its last test did. The
 * dispatcher also ends one, as failed, once its worker has had it for 1 hour.
 * With no dispatcher, one that reports nothing goes on until someone stops it.
 * While a step of a card is running there, the run is logged as that step's,
 * and when all of them pass on code that they failed on earlier in the card's
 * run, the tests that failed are filed as cards, as fileFlaky says. Every run counts in hive compute, with the card when it was a step's, but for
 * one that someone stopped or that the dispatcher ended. The checkout of a
 * routine is for testForRoutine. With `areas`, it runs only those, wherever that
 * is, or throws why it can't, before it runs anything.
 */
export async function runTests(checkout: string, areas: string[] = []): Promise<number> {
  const routine = routineIn(checkout);
  if (areas.length > 0) {
    const why = whyNoAreas(checkout, areas, routine);
    if (why !== null) throw new HiveError(why);
  }
  if (routine !== null) return testForRoutine(checkout, routine);
  const run = isLocked(checkout) ? readRun(checkout) : null; // A run of the tests by hand needs none, so one that something other than hive changed doesn't keep it.
  const inStep = run !== null;
  const factory = inStep ? factoryFor(run) : undefined;
  const step = inStep ? position(factory!, run).next : undefined;
  refuseIfNotHere(checkout); // Before it notes or logs a run.
  const free = lockTests(checkout);
  if (free === null) throw new HiveError("The tests are running in this checkout already. Wait until they end.");
  let tested: Tested;
  try {
    noteIfPossible(checkout, TO_RUN, areas); // First of all, or the note and the count of the run before would pass for this one's until its tests start.
    const card = inStep ? headOf(run.card) : undefined;
    const some = areas.length > 0 ? areas : undefined;
    const first = step !== undefined && factory!.steps[step]?.testsFirst === true; // Its runs go out before those of others that wait.
    const dispatcher = dispatcherHere();
    const sayNone = () => console.error("No dispatcher is running, so the tests run here.");
    if (dispatcher === null) sayNone();
    const test = async (waited?: () => void) => {
      const queue = `${inStep ? "card" : "checkout"} ${checkout}`;
      if (dispatcher !== null) {
        const { shards, pins, pinned, packages } = rulesFor(checkout, areas);
        for (const { area, machine } of pins) console.error(plain(`${area} runs on ${machine}, where the repo's hive.yaml pins it.`));
        const rest = restOf(areas, pins);
        const { wanted, estimate } = shards === null || rest === null ? AS_ONE : shardsWanted(checkout, rest, pinned);
        const hasPins = pins.length > 0;
        const { split, fewer } = shards === null || wanted === 1 ? { split: null } : await splitAtLevel(wanted, shards, hasPins);
        if (split !== null && estimate !== null) console.error(`hive has counted no run of these tests that passed, so it estimates ${Math.round(estimate)} seconds, by ${TIMES}.`);
        const parts = partsOf(rest, pins, split);
        const queued: Queued = { split: randomUUID(), wanted, why: fewer };
        if (parts.length > 1) {
          const joined = await testInParts(dispatcher, checkout, queue, parts, split, { areas, first, packages, card, queued });
          if (joined !== null) return joined; // Each part was counted by itself.
        } else {
          const { name, ...part } = parts[0]!;
          const through = await testThrough(dispatcher, checkout, queue, { ...part, first, packages, pictures: true, queued });
          if (through !== null) return counted(checkout, through, { card, areas: part.areas });
        }
        sandboxed(checkout).done(); // For why they can't run here, before it says that they do.
        sayNone(); // It has just ended.
      }
      return counted(checkout, await testNoted(checkout, { areas, waited, pictures: true }), { card, areas: some });
    };
    tested = await (step !== undefined ? logTests(checkout, run!, step, test, some) : test());
  } finally {
    free();
  }
  // Once the tests are free again, since the trackers can take a while. It never throws.
  if (step !== undefined && tested.code === 0 && !tested.stopped && areas.length === 0) await fileFlaky(checkout, run!);
  if (process.connected && !tested.stopped) process.send!("ran"); // For a hive bench that started this, since tests that couldn't run have the exit code of tests that failed.
  return tested.code;
}

/** With no dispatcher to take the tests of `checkout`, throws why they can't run there, as sandboxed says, when they can't. */
export function refuseIfNotHere(checkout: string): void {
  if (dispatcherHere() === null) sandboxed(checkout).done();
}

/** A test area that the repo's hive.yaml pins, and the machine, as it names that. */
interface Pin {
  area: string;
  machine: string;
}

/** A test area with no / at its end, as an agent may write a folder. */
const bare = (area: string) => area.replace(/\/+$/, "");

/** Whether an area is the other one, or a folder that holds it. */
const holds = (outer: string, inner: string) => outer === inner || inner.startsWith(`${outer}/`);

/**
 * How the repo's hive.yaml on origin's default branch has a run of `areas` of
 * `checkout` go, or of all the tests with none: into how many shards it can be
 * split at most, which is Infinity when the file sets no most, or null when it
 * can't be split, and as `pins` the pinned areas that it runs, by
 * themselves or in a folder that holds them. `pinned` has the names of all the areas
 * that the repo pins, also those that the run doesn't hold, since a run of all the
 * tests leaves out each of them. When hive can't tell, or the repo's
 * just test takes no areas, so that a pinned one can't be a run of its own, there
 * are none in either, and it says why. `packages` has the apt packages that the
 * tests need, by packagesFor, and none when hive can't tell, which it says too.
 */
function rulesFor(checkout: string, areas: string[]): { shards: number | null; pins: Pin[]; pinned: string[]; packages: string[] } {
  const isAll = areas.length === 0;
  const noPins = (why: string) => console.error(plain(`The tests run with no area pinned, since hive can't tell which are: ${why}`));
  let rules: ReturnType<typeof readTestRules>;
  try {
    rules = readTestRules(checkout);
  } catch (error) {
    console.error(plain(`The tests run as one, since hive can't tell whether to run them in shards: ${saidBy(error)}`));
    noPins(saidBy(error));
    noPackages(saidBy(error), sayHere);
    return { shards: null, pins: [], pinned: [], packages: [] };
  }
  const packages = packagesFor(checkout, rules.packages, sayHere);
  const all = Object.entries(rules.testOn).map(([area, machine]) => ({ area: bare(area), machine }));
  const pins = all.filter(({ area }) => isAll || areas.some((asked) => holds(bare(asked), area)));
  const pinned = all.map(({ area }) => area);
  const { shards } = rules;
  if (!isAll || pins.length === 0) return { shards, pins, pinned, packages }; // Whether it takes the areas that were asked for is known already.
  try {
    if (takesAreas(checkout)) return { shards, pins, pinned, packages };
    noPins("this repo's just test takes no areas.");
  } catch (error) {
    noPins(saidBy(error));
  }
  return { shards, pins: [], pinned: [], packages };
}

/** Says a line on stderr, or in the open file `out` of a routine's run. */
type Say = (text: string) => void;
const sayHere: Say = (text) => console.error(plain(text));
const sayIn = (out: number): Say => (text) => void writeSync(out, `${plain(text)}\n`);

const noPackages = (why: string, say: Say) => say(`The tests run with no packages installed for them, since hive can't tell which they need: ${why}`);

/** The packages that hive test hands in with a run, of those that the repo's hive.yaml names: all of them, or none when an agent could have had git read another hive.yaml, or hive can't tell whether, and then it tells `say` why. Root installs them, so none may be of an agent's choice. */
function packagesFor(checkout: string, named: string[], say: Say): string[] {
  if (named.length === 0) return [];
  try {
    const file = settingsAgentsCanWrite(checkout);
    if (file === null) return named;
    say(`The tests run with no packages installed for them, since an agent could change where git reads hive.yaml from: git takes settings from ${file}.`);
  } catch (error) {
    noPackages(saidBy(error), say);
  }
  return [];
}

/** The packages that a routine's run of the tests of `checkout` takes along, by packagesFor, or none when hive can't tell which the repo's hive.yaml names. Why there are none goes to `out`, the run's own output. Nothing is said of shards or pinned areas, since such a run never has any. */
function packagesOfRoutine(checkout: string, out: number): string[] {
  const say = sayIn(out);
  let named: string[];
  try {
    named = readTestRules(checkout).packages;
  } catch (error) {
    noPackages(saidBy(error), say);
    return [];
  }
  return packagesFor(checkout, named, say);
}

/** What a run has beside its pinned areas. */
interface Rest {
  /** The areas that it runs, or none for all of them. */
  areas: string[];
  /** The pinned areas, which it leaves out. */
  without: string[];
}

/** What a run of `areas`, or of all the tests with none, has beside `pins`: the areas that none of them holds. It is null when only pinned areas were asked for, since a rest with no areas would be all the tests. */
function restOf(areas: string[], pins: Pin[]): Rest | null {
  const rest = areas.filter((asked) => !pins.some(({ area }) => holds(area, bare(asked))));
  return areas.length > 0 && rest.length === 0 ? null : { areas: rest, without: pins.map(({ area }) => area) };
}

/** How hive test begins to say why a run isn't split, or why the rest of it isn't, when it has pinned areas too. */
const asOne = (hasPins: boolean) => `The ${hasPins ? "other " : ""}tests run as one, since`;

/** What the list of test files at TIMES has for a rest. */
interface Listed {
  /** The seconds of every file on the list, by its path. */
  times: Map<string, number>;
  /** Those of its files that are in the areas of the rest and in none that it leaves out. */
  own: string[];
}

/**
 * What the list at TIMES in `checkout` has for a rest of some areas. A file counts by
 * its line alone, also when it is gone. It is null for a rest of all the tests, when
 * the list isn't there or can't be used, and when an area has no file on it, where one
 * that is left out does count. A bad list neither fails the run nor has hive test say so.
 */
function listedFor(checkout: string, { areas, without }: Rest): Listed | null {
  if (areas.length === 0) return null;
  let times: Map<string, number>;
  try {
    times = readTimes(path.join(checkout, TIMES));
  } catch {
    return null;
  }
  const files = [...times.keys()];
  const asked = areas.map(bare);
  if (!asked.every((area) => files.some((file) => inArea(file, area)))) return null;
  return { times, own: files.filter((file) => asked.some((area) => inArea(file, area)) && !without.some((area) => inArea(file, area))) };
}

/** The most shards that a rest goes as: one for each of its listed files, and at least 1. There is no most, which is Infinity, when listedFor gives nothing. */
const mostShards = (listed: Listed | null) => (listed === null ? Infinity : Math.max(1, listed.own.length));

/**
 * How many seconds a rest that has no run that counts is estimated to take: as much of
 * what a run of all the tests took before, as secondsBefore says, as its files have of
 * the seconds on the list. Such a run leaves out each area in `pinned`, which are all
 * that the repo pins, so their files count in neither sum. It is null when listedFor
 * gives nothing, when no run of all the tests counts, when no file of the rest is left,
 * and when those that are left on the list have 0 seconds in all. It throws when the
 * runs can't be read.
 */
function estimateOf(checkout: string, listed: Listed | null, pinned: string[]): number | null {
  const all = secondsBefore(checkout, [], pinned);
  if (listed === null || all === null) return null;
  const { times, own } = listed;
  const counts = (file: string) => !pinned.some((area) => inArea(file, area));
  const sum = (files: string[]) => files.reduce((sum, file) => sum + times.get(file)!, 0);
  const files = own.filter(counts);
  const listedSeconds = sum([...times.keys()].filter(counts));
  return files.length === 0 || listedSeconds === 0 ? null : (all * sum(files)) / listedSeconds;
}

/** Into how many shards a run is best split, and how many seconds that goes by when they are an estimate, or null when they aren't. */
interface Wanted {
  wanted: number;
  estimate: number | null;
}

/** A run that is better left whole, or that hive can't tell the seconds of. */
const AS_ONE: Wanted = { wanted: 1, estimate: null };

/**
 * Into how many shards a rest is best split, by how long its tests took before, as
 * secondsBefore says, or else by what estimateOf says, given all the areas that the
 * repo pins: one for each SECONDS_A_SHARD, to the nearest whole number, but
 * no more than mostShards says, and at least 1, for a run that is better left whole.
 * When hive can't tell how long they take, it is 1 too, and it says why. It says
 * nothing of an estimate, since the run may still go as one.
 */
function shardsWanted(checkout: string, rest: Rest, pinned: string[]): Wanted {
  const { areas, without } = rest;
  const why = asOne(without.length > 0);
  const listed = listedFor(checkout, rest);
  let before: number | null;
  let estimate: number | null;
  try {
    before = secondsBefore(checkout, areas, without);
    estimate = before === null ? estimateOf(checkout, listed, pinned) : null;
  } catch (error) {
    console.error(plain(`${why} hive can't read how long these tests took: ${saidBy(error)}`));
    return AS_ONE;
  }
  const seconds = before ?? estimate;
  if (seconds === null) {
    console.error(`${why} hive has counted no run of these tests that passed, so it can't tell how long they take.`);
    return AS_ONE;
  }
  return { wanted: Math.min(mostShards(listed), Math.max(1, Math.round(seconds / SECONDS_A_SHARD))), estimate }; // It rounds a half up.
}

/** A run that hive test hands in to the dispatcher, by itself or as one of several that make up the run that was asked for. */
interface Part {
  /** What hive test calls it as it ends, and over what it printed, where a pinned one's machine follows. */
  name: string;
  /** The areas that it runs, or undefined for all of them. */
  areas?: string[] | undefined;
  /** Which shard it is, such as 2/4, of those areas, or of all the tests. */
  shard?: string | undefined;
  /** The areas that it leaves out, since each is another part. */
  without?: string[] | undefined;
  /** The only machine that it is to go to, as the repo's hive.yaml names it. */
  pinned?: string | undefined;
}

/**
 * The runs that a run goes as: one for each of `pins`, and then the `rest`, when
 * there is one, in shards when there is a `split`, each with the areas of the rest.
 * The rest leaves out all that is pinned, and a pinned area leaves out each other
 * one inside it.
 */
function partsOf(rest: Rest | null, pins: Pin[], split: Split | null): Part[] {
  const orNone = (names: string[]) => (names.length > 0 ? names : undefined);
  const pinned = pins.map(({ area, machine }): Part => ({
    name: area,
    areas: [area],
    pinned: machine,
    without: orNone(pins.map((other) => other.area).filter((other) => other !== area && holds(area, other))),
  }));
  if (rest === null) return pinned;
  const others = { areas: orNone(rest.areas), without: orNone(rest.without) };
  if (split === null) return [...pinned, { name: "The other tests", ...others }];
  return [...pinned, ...Array.from({ length: split.n }, (_, i): Part => ({ name: `Shard ${i + 1} of ${split.n}`, shard: `${i + 1}/${split.n}`, ...others }))];
}

/** Into how many shards a run goes, and why that many, as hive test says it. */
interface Split {
  n: number;
  why: string;
}

/** What the dispatcher is told of how a hive test splits its run, for the Services tile. */
interface Queued {
  /** The id that all the runs of this hive test share, and those of no other. */
  split: string;
  /** Into how many shards the run was best split, as shardsWanted has it, or 1 when it can't be split. It isn't of the pinned areas. */
  wanted: number;
  /** Why it got fewer, or undefined when it didn't. */
  why?: string | undefined;
}

/** What the dispatcher is told when it couldn't say how its machines stand, or had just ended. */
const CANT_SAY = "the dispatcher couldn't say which machines are free";

/** Into how many shards a run goes now, as shardsNow has it, by the shards of the rent level that holds, or as one while those are off. */
async function splitAtLevel(wanted: number, testShards: number, hasPins: boolean): Promise<{ split: Split | null; fewer?: string }> {
  const { level, shards } = shardsOrAuto();
  return shards === "off" ? neverSplit(level, hasPins) : shardsNow(wanted, { level, most: shards === "auto" ? Infinity : shards }, testShards, hasPins);
}

/**
 * Into how many shards a run goes now that is best split into `wanted`, 2 or more,
 * as shardsWanted has it, when `most` is the number that is set as the shards of `level`,
 * the rent level that holds, or Infinity at auto, and `testShards` is the most that the repo's hive.yaml
 * gives, or Infinity when that sets no most. It asks the dispatcher how its
 * machines stand, just before the run is handed in. The run goes as one, and it says why, when fewer than
 * 2 machines could take it, or when the dispatcher can't say. Otherwise it goes as the
 * smallest of `wanted`, `most`, `testShards` and the number of machines that could take it,
 * and the first of those that is the smallest is why. It is said to be by how long
 * the tests took also when mostShards made `wanted` smaller, or when that goes by an estimate. The runs
 * that wait change nothing of it. The machines that could take it are the connected ones, as
 * couldTake says, and those that may still come by the level that the dispatcher rents at, as
 * `mayCome` of State has them. So a shard may wait for a busy one, or for one that is still to be rented, for which
 * the level can have it wait first. When the dispatcher has just ended, it goes as
 * one, and says nothing, since handing it in says that none runs. With `hasPins`,
 * all of this is of the rest of the run, beside its pinned areas. Those aren't
 * counted here, so one of them or a shard may wait for a machine. The `split` is null
 * for a run that goes as one, and `fewer` is why it isn't `wanted`, in the words that
 * the Services tile shows.
 */
async function shardsNow(wanted: number, { level, most }: { level: Level | null; most: number }, testShards: number, hasPins: boolean): Promise<{ split: Split | null; fewer?: string }> {
  const why = asOne(hasPins);
  const stands = await standsOrWhy(hasPins);
  if (stands === null) return { split: null, fewer: CANT_SAY };
  const machines = stands.machines.filter(couldTake).length + (stands.mayCome ?? 0);
  if (machines < 2) {
    const fewer = machines === 1 ? "only 1 machine could take them" : "no machine could take them now";
    console.error(`${why} ${fewer}.`);
    return { split: null, fewer };
  }
  const n = Math.min(wanted, most, testShards, machines);
  if (n === wanted) return { split: { n, why: "by how long they took before" } };
  if (n === most) return { split: { n, why: `as hive rent set ${level} shards says` }, fewer: `shards at ${level} is ${n}` };
  if (n === testShards) return { split: { n, why: "as the repo's hive.yaml says" }, fewer: `test-shards in hive.yaml is ${n}` };
  return { split: { n, why: "one for each machine that could take them" }, fewer: `only ${n} machines could take them` };
}

/** Whether the machine counts as one that could take a run that isn't pinned, now or once it has ended the run that it has, by what the dispatcher says of it. That doesn't say of a busy machine that it is held, so one that is counts until its run has ended, though it gets no other. One that is kept for pinned runs counts as any other, since it takes such a run while no other that could is free, and so does a spare. What a dispatcher of an older hive leaves out keeps no machine from counting. */
const couldTake = ({ state, isOff, isConnected }: Stand) => (state === "idle" || state === "busy") && isOff !== true && isConnected !== false;

/** How the dispatcher's machines stand, or null when it can't say, for which the run goes as one, and hive test says why. When the dispatcher has just ended, it is null too, and nothing is said, since handing the run in says that none runs. */
async function standsOrWhy(hasPins: boolean): Promise<Stands | null> {
  try {
    return await standsHere();
  } catch (error) {
    console.error(plain(`${asOne(hasPins)} the dispatcher can't say which machines are free: ${saidBy(error)}`));
    return null;
  }
}

/**
 * The rent level that holds now and its shards, or null and auto when either can't be
 * told, for which hive test says why. runTests asks it only for a run that wants 2 or
 * more shards, so that no other says that a file can't be read.
 */
function shardsOrAuto(): { level: Level | null; shards: Shards } {
  try {
    const level = levelNow();
    const { figures, noShards } = readFigures();
    const why = noShards[level];
    if (why !== undefined) throw new HiveError(why);
    return { level, shards: figures[level].shards };
  } catch (error) {
    console.error(plain(`The tests go as if the level's shards were auto, since hive can't tell what they are set to: ${saidBy(error)}`));
    return { level: null, shards: "auto" };
  }
}

/** How a run that is best split into 2 or more shards goes while the shards of `level`, the rent level that holds, are off: as one, and hive test says why. The dispatcher isn't asked how its machines stand. */
function neverSplit(level: Level | null, hasPins: boolean): { split: null; fewer: string } {
  const fewer = `shards at ${level} is off`;
  console.error(`${asOne(hasPins)} ${fewer}.`);
  return { split: null, fewer };
}

/** Says when one shard held up the last split run of what a shard is of, as unevenBefore finds it, so that whoever looks after the repo's tests can deal them out better. The run goes the same way whatever this finds, also when the history can't be read, and then it says nothing. */
function sayUneven(folder: string, { areas = [], without = [] }: Part): void {
  try {
    const uneven = unevenBefore(folder, areas, without);
    if (uneven === null) return;
    const { shard, of, seconds, others } = uneven;
    console.error(`The shards of the last such run were uneven: shard ${shard} of ${of} took ${Math.round(seconds)} seconds, and the others ${Math.round(others)} on average.`);
  } catch {
    // The tests count for more than how the last ones went.
  }
}

/**
 * Runs the tests of `folder` through the dispatcher as `parts`, each a run
 * of its own in `queue`, so that free workers run them side by side: the pinned
 * areas, and the rest, or all else as the shards of `split`, whose number it says
 * the why of, and whether those of the last such run were uneven. The pinned ones are handed in first, and the others only once the
 * dispatcher has taken each of those, so that none of the others gets a machine
 * that a pinned one would then wait for. When it doesn't take a pinned one, the
 * others aren't handed in. A shard gets TEST_SHARD=i/n, and a part that leaves
 * areas out gets TEST_WITHOUT. It gives back how
 * they went as one run: it passed when each part did, it ran from the start of
 * the first to the end of the last, and its tests are those of all of them.
 * Each part is counted in hive compute by itself, with the card and
 * which part it was, and each shard with an id that only the shards of this run
 * have. What each prints is kept apart until all have ended, and
 * then printed in their order, followed by the tests that failed in any of them.
 * The pictures that the tests of all of them made are then put in the checkout
 * together, in that order, as keepPictures says, unless one of them was ended as
 * below, and what there is to say of them goes to stderr, before the tests that failed.
 * A part that the dispatcher's hour or the silence of its tests ended ends the
 * run as failed, and cancels the others. So does one that throws, as a pinned one
 * does that can't run on its machine, and stopping
 * hive test stops them all. Gives back null when the dispatcher ended before it
 * had said that it has a part, and the others are cancelled then. `areas` has
 * those that were asked for, or none for all the tests.
 */
async function testInParts(dispatcher: Dispatcher, folder: string, queue: string, parts: Part[], split: Split | null, { areas, first, packages, card, queued }: { areas: string[]; first: boolean; packages: string[]; card: Use["card"]; queued: Queued }): Promise<Tested | null> {
  const began = Date.now();
  const runs = parts.length === split?.n ? "shards" : "runs";
  const doing = parts.map(() => TO_RUN);
  const counts: Counts[] = parts.map(() => ({ passed: 0, failed: 0, total: 0 }));
  /** Has the checkout's report count the tests of all the parts. How many there are in all is known only when each part has said it. */
  const report = () => {
    const sum = (pick: (counts: Counts) => number) => counts.reduce((all, one) => all + pick(one), 0);
    reportTests(folder, { passed: sum(({ passed }) => passed), failed: sum(({ failed }) => failed), total: counts.every(({ total }) => total > 0) ? sum(({ total }) => total) : 0 });
  };
  const note = () => {
    try {
      noteTests(folder, inParts(doing, runs), areas);
      report(); // Which noting what it does has emptied.
    } catch {
      // Such as a disk that is full. The tests count for more than the note.
    }
  };
  const stopAll = new AbortController();
  let isStopped = false;
  const onStop = () => {
    isStopped = true;
    stopAll.abort();
  };
  for (const name of STOPS) process.on(name, onStop);
  const outputs = parts.map((_, i) => fileOf(folder, `hive-tests-part-${i + 1}.txt`));
  const files: number[] = [];
  try {
    const of = codeOf(folder); // As in handIn.
    const packedFiles = packed(folder);
    for (const output of outputs) {
      rmSync(output, { force: true }); // A hive that was killed may have left it.
      files.push(openOwn(output, "a"));
    }
    const go = split === null ? `The tests go as ${parts.length} runs` : `The tests run as ${split.n} shards, ${split.why}`;
    console.error(`${go}, and what they print shows once all have ended.`);
    if (split !== null) sayUneven(folder, parts.find(({ shard }) => shard !== undefined)!);
    note();
    /** For each part, resolved once the dispatcher has taken it, or once it has ended without that. */
    const handedIn = parts.map(() => Promise.withResolvers<void>());
    const pinnedFirst = Promise.all(handedIn.filter((_, i) => parts[i]!.pinned !== undefined).map(({ promise }) => promise));
    const joint = (i: number): Joint => ({
      files: packedFiles,
      of,
      taken: handedIn[i]!.resolve,
      note: (now) => {
        doing[i] = now;
        note();
      },
      count: (now) => {
        counts[i] = now;
        try {
          report();
        } catch {
          // As in note.
        }
      },
      stop: stopAll.signal,
    });
    const ended: number[] = [];
    const settled = await Promise.allSettled(
      parts.map(async ({ name, ...part }, i) => {
        try {
          if (part.pinned === undefined) await pinnedFirst;
          const ran = await handIn(dispatcher, folder, queue, { ...part, out: files[i], joint: joint(i), first, packages, pictures: true, queued }, { file: files[i], startAnew: () => {} });
          doing[i] = "";
          if (ran === null) stopAll.abort();
          else {
            ended.push(i);
            if (!ran.stopped) {
              counted(folder, ran, { card, areas: part.areas, shard: part.shard, split: part.shard === undefined ? undefined : queued.split, without: part.without });
              console.error(`${name} ${ran.code === 0 ? "passed" : "failed"} on ${ran.on ?? ownNameOrOwn()}.`);
            }
            if (ran.overdue) stopAll.abort();
          }
          note();
          return ran;
        } catch (error) {
          stopAll.abort();
          throw error;
        } finally {
          handedIn[i]!.resolve(); // Only once the others are stopped, when it wasn't taken.
        }
      }),
    );
    const printed = () => {
      const all = outputs.flatMap((output, i) => {
        const text = readFileSync(output);
        if (text.length === 0) return [];
        const { name, pinned } = parts[i]!;
        return [Buffer.from(plain(`${name}${pinned === undefined ? "" : ` on ${pinned}`}:\n`)), text, Buffer.from(text.at(-1) === 0x0a ? "" : "\n")];
      });
      return Buffer.concat(all);
    };
    const thrown = settled.find((one) => one.status === "rejected");
    if (thrown !== undefined) {
      if (!isStopped) process.stdout.write(printed());
      throw thrown.reason;
    }
    const all = settled.map((one) => (one as PromiseFulfilledResult<Ran | null>).value);
    if (all.includes(null)) return null;
    const ran = all as Ran[];
    const joined = ran.map(({ report }) => (report === "" || report.endsWith("\n") ? report : `${report}\n`)).join("");
    const failed = ran.reduce((all, { failed }) => all + failed, 0);
    const code = isStopped ? 1 : (ran.find(({ code }) => code !== 0)?.code ?? 0);
    const last = ran[ended.at(-1) ?? parts.length - 1]!;
    const cpus = ran.map(({ cpu }) => cpu);
    const tested: Tested = {
      code,
      stopped: isStopped,
      on: last.on,
      seconds: Math.round((Date.now() - began) / 1000),
      tests: ran.reduce((all, { tests = 0 }) => all + tests, 0),
      waited: Math.min(...ran.map(({ waited = 0 }) => waited)),
      cpu: cpus.every((cpu) => cpu !== undefined) ? Number(cpus.reduce((all, cpu) => all + cpu!, 0).toFixed(2)) : undefined,
    };
    if (isStopped) return tested; // Nothing more is said, as of one run that was stopped.
    const part = code === 0 ? "" : failedPart(joined, failed);
    const text = printed();
    const came = ran.some(({ overdue }) => overdue) ? [] : ran.flatMap(({ pictures }, i) => (pictures === undefined ? [] : [{ run: parts[i]!.name, came: pictures.came }]));
    const pictures = () => sayPictures(keepPictures(folder, came, of, ran.map(machineOf)));
    if (process.env.HIVE_FOR_AGENT === "yes") {
      const said = pictures();
      process.stdout.write(code === 0 ? text : forAgent(text, part, said));
    } else {
      process.stdout.write(text);
      pictures();
      process.stdout.write(part);
    }
    return tested;
  } finally {
    for (const name of STOPS) process.off(name, onStop);
    for (const file of files) closeSync(file);
    for (const output of outputs) rmSync(output, { force: true });
  }
}

/** What hive notes while the parts of a run wait or run, by what each of them does, which is "" once it has ended, and by what they are: `shards` when all of them are, or else `runs`. */
function inParts(doing: string[], runs: string): string {
  const on = "running the tests on ";
  const machines = [...new Set(doing.filter((one) => one.startsWith(on)).map((one) => one.slice(on.length)))];
  const waiting = doing.filter((one) => one !== "" && !one.startsWith(on)).length;
  if (machines.length === 0) return `${TO_RUN} in ${doing.length} ${runs}`;
  return `running the tests in ${doing.length} ${runs}, on ${machines.join(", ")}${waiting === 0 ? "" : `, with ${waiting} waiting`}`;
}

/** The checkout as it stands, packed for the dispatcher, or why it can't be. */
function packed(folder: string): Buffer {
  try {
    return pack(folder);
  } catch (error) {
    throw new HiveError(`The checkout couldn't be packed for its tests: ${saidBy(error)}`);
  }
}

/** Why the tests of `checkout` can't be run by area, or null when they can. just is asked last, so that it runs only when nothing else is in the way. */
function whyNoAreas(checkout: string, areas: string[], routine: RoutineNote | null): string | null {
  const odd = areas.find((area) => !AREA.test(area));
  if (odd !== undefined) return `${JSON.stringify(odd)} can't be the name of a test area. It can have only letters, digits, _, -, . and /, with no - at its start.`;
  if (routine !== null) return "The tests of a routine can't be run by area. Run hive test with no areas.";
  if (!takesAreas(checkout)) return "This repo's just test takes no areas. Run hive test with none, which runs all the tests.";
  return null;
}

/** Has just print what is in the justfile, and runs none of it. With no just, it exits with 127. */
const DUMPED = `command -v just > /dev/null || exit 127
exec just --dump --dump-format json`;

/** Whether the test recipe in the justfile of `checkout` takes any number of arguments. Throws as recipesOf does. */
export function takesAreas(checkout: string): boolean {
  return recipesOf(checkout).takesAreas;
}

/**
 * What the justfile of `checkout` has: whether its test recipe takes any number of
 * arguments, and whether there is a recipe changed, which askRecipe runs. A justfile can import any file, and just quotes the line that it
 * can't read. So on a Mac just runs in the tests' sandbox, which hides the user's
 * keys, and an agent is told nothing of what just said, only that it can't read
 * the justfile, or that it was ended or couldn't start. Where there is no
 * sandbox-exec, just runs with none, also when the tests may not. Throws why when just can't
 * say, when there is none, or when the sandbox can't start.
 */
export function recipesOf(checkout: string): { takesAreas: boolean; hasChanged: boolean } {
  const { shell, script, done } = sandboxed(checkout, { script: DUMPED, onlyReads: true });
  let ran: SpawnSyncReturns<string>;
  try {
    ran = spawnSync(shell, ["-c", script, "hive"], { cwd: checkout, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: keylessEnv(), maxBuffer: Infinity });
  } finally {
    done();
  }
  const { status, signal, stdout, stderr, error } = ran;
  if (status === 127) throw new HiveError(NO_JUST);
  if (status !== 0) {
    const isAgents = process.env.HIVE_FOR_AGENT === "yes";
    if (isAgents && status !== null) throw new HiveError("just can't read this repo's justfile, so hive can't tell whether its just test takes areas");
    const how = error?.message ?? (status === null ? `just was ended by ${signal}` : `just ended with ${status}`); // None of it is just's own text.
    throw new HiveError(`just can't say whether this repo's just test takes areas: ${(!isAgents && stderr?.trim()) || how}`);
  }
  const { recipes } = JSON.parse(stdout) as { recipes: Record<string, { parameters: { kind: string }[] }> };
  return { takesAreas: recipes.test?.parameters.some(({ kind }) => kind === "star" || kind === "plus") ?? false, hasChanged: recipes.changed !== undefined };
}

const NO_JUST = "just isn't installed, or isn't on your PATH";

/** How long the repo's own recipe changed can take, in seconds. docs/tests.md names it too. */
export const RECIPE_LIMIT = 60;

/** Runs just changed, and starts it no more once a signal has reached it. just isn't the last command, so that no shell runs it in its own place: overdue.sh goes by what the shell started. */
const ASKS = `stopped=
trap stopped=yes INT TERM HUP
command -v just > /dev/null || exit 127
[ -z "$stopped" ] || exit 1
just changed
exit $?`;

/** How the repo's recipe changed ended, and what it printed. */
interface Asked {
  code: number;
  /** hive was stopped meanwhile, and the recipe with it. */
  stopped: boolean;
  /** It took longer than it may, so it was stopped. */
  overdue: boolean;
  out: string;
  err: string;
}

/**
 * Runs the recipe changed of the justfile in `checkout`, which picks the areas for
 * hive test --changed, with `files` on its standard input, one on each line. It is
 * the repo's own code, so it gets the environment of the tests and runs in their
 * sandbox, but can't write the checkout or its git folders there. Where there is no
 * sandbox-exec, it runs only once the owner has let the tests run, as sandboxed
 * says, or this throws why not. After `limit` seconds, or when hive is stopped,
 * overdue.sh stops it with all that it started. What it reads and prints goes
 * through files, so that nothing that it leaves running can hold this up. They have
 * no name once it starts, since it can write the temporary folders: a link that it
 * put in the place of one would have hive read what the sandbox hides from it.
 */
export async function askRecipe(checkout: string, files: string[], limit: number): Promise<Asked> {
  const { shell, script, done } = sandboxed(checkout, { script: ASKS, onlyReads: true, runsRepo: true });
  const open: number[] = [];
  try {
    const folder = mkdtempSync(path.join(tmpdir(), "hive-changed-"));
    try {
      for (const [name, flags] of [["files", "wx+"], ["out", "ax+"], ["err", "ax+"]] as const) open.push(openSync(path.join(folder, name), flags, 0o600)); // x fails on a link too.
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
    const [input, out, err] = open as [number, number, number];
    writeSync(input, files.map((file) => `${file}\n`).join(""), 0); // At 0, which leaves the recipe to read from there.
    const watch = await watchRun("ignore", "watch_limit", String(limit));
    const recipe = spawn(shell, ["-c", script, "hive"], { cwd: checkout, stdio: open, env: testsEnv() });
    watch.begin(recipe);
    const { code, stopped } = await end(recipe, watch.stop);
    const overdue = await watch.end();
    return { code, stopped, overdue, out: textOf(out), err: textOf(err) };
  } finally {
    for (const file of open) closeSync(file);
    done();
  }
}

/** All that an open file holds, from its start, wherever the process that wrote it has left off. */
function textOf(file: number): string {
  return startOf(file, fstatSync(file).size).toString();
}

/**
 * Runs the tests in a routine's checkout, as runTests does elsewhere. Its agent
 * can start several runs at once. While a dispatcher runs, they all go to it, in
 * a queue of the routine's own, each as one run that takes along the packages that
 * packagesOfRoutine gives, and otherwise they go one after another, always here, and take turns with all other runs of all the tests here. Each is logged as the routine's and has its output kept, with one line
 * printed that says how it ended and where that is. With no dispatcher, and when
 * they can't run here, it throws why. keepRun notes that for the routine, but for
 * that it takes a lock, which needs ps. Where the sandbox can't start, ps may not
 * either, so why is asked first, and counts for more than that ps failed.
 */
async function testForRoutine(checkout: string, routine: RoutineNote): Promise<number> {
  let why: unknown = null;
  try {
    refuseIfNotHere(checkout);
  } catch (error) {
    why = error;
  }
  try {
    return await testKept(checkout, routine);
  } catch (error) {
    throw why ?? error;
  }
}

/** Does what testForRoutine says, but for why they can't run where ps can't. */
async function testKept(checkout: string, { name, kept }: RoutineNote): Promise<number> {
  const done = noteTester(checkout);
  try {
    // Asked only now, so that no run begins that the routine doesn't know of as it stops them.
    if (routineIn(checkout)?.over) throw new HiveError("The routine has ended, so its checkout gets no more runs of the tests.");
    const dispatcher = dispatcherHere();
    const free = dispatcher === null ? await whenFree(() => lockTests(checkout), LOOK) : null;
    try {
      const { tested, run } = await keepRun(checkout, kept, (out, load, filesRan) =>
        logTests(checkout, null, name, async (waited) => {
          const through = dispatcher === null ? null : await testThrough(dispatcher, checkout, `routine ${name}`, { out, load, filesRan, packages: packagesOfRoutine(checkout, out), queued: { split: randomUUID(), wanted: 1 } });
          if (through !== null) return counted(checkout, through);
          // With no dispatcher, or when it ended before it had the run.
          const own = free ?? (await whenFree(() => lockTests(checkout), LOOK));
          try {
            return counted(checkout, await testNoted(checkout, { out, load, filesRan, waited }));
          } finally {
            if (free === null) own?.();
          }
        }),
      );
      if (run !== null) console.log(`Run ${run.n} ${howEnded(run)}. All that it printed is in ${RUNS_FOLDER}/${outputOf(run.n)}.`);
      return tested.code;
    } finally {
      free?.();
    }
  } finally {
    done();
  }
}

/** Counts a run in hive compute, unless it was stopped, and gives it back. `of` says what it was of. A run that no dispatcher had waited 0 seconds there. */
function counted(checkout: string, tested: Tested, of: Pick<Use, "card" | "areas" | "shard" | "split" | "without"> = {}): Tested {
  const { code, stopped, on, waited = 0, seconds, cpu } = tested;
  if (!stopped && cpu !== undefined) countUse(checkout, { on, waited, seconds, cpu, passed: code === 0, tests: endedIn(checkout, tested), ...of });
  return tested;
}

/**
 * Hands them in to the dispatcher, in the queue called `queue`, as the checkout
 * stands now, and shows what its worker tells of them. When that worker is lost,
 * the tests start again on the next one. When the dispatcher stops, this waits
 * until one runs again, and goes on with the same run from how far it got. The
 * dispatcher cancels the run when this is stopped, or a while after it was killed.
 * Gives back null when the dispatcher ended before it had said that it has the run.
 * With `out`, all of that goes to this open file,
 * and other runs of the same checkout may go on meanwhile. So this one then notes
 * what it does and how far it is only while it is the one on this computer, for
 * the Herdr panel. A dispatcher of an older hive would run all the tests in place
 * of `areas`, give a run that is `pinned` to any machine, run the areas that are
 * to be left out too, or have no `packages` installed, so this cancels the run then, and throws why.
 * With `pictures`, those that the tests made are put in the checkout, as withPictures
 * says. An older dispatcher brings none back.
 */
async function testThrough(dispatcher: Dispatcher, folder: string, queue: string, own: Own): Promise<Tested | null> {
  return printing(folder, own.out, async (output) => {
    const ran = await handIn(dispatcher, folder, queue, own, output);
    return ran === null ? null : withPictures(folder, ran);
  });
}

/** Puts the pictures that the tests of a run that went as one made in the checkout `folder`, as keepPictures says, when it asked for them and ended by itself. What there is to say of them goes to stderr, before printing adds the tests that failed. */
function withPictures(folder: string, ran: Ran): Ran {
  if (ran.pictures === undefined || ran.stopped || ran.overdue) return ran;
  const { came, of } = ran.pictures;
  return { ...ran, said: sayPictures(keepPictures(folder, [{ run: null, came }], of, [machineOf(ran)])) };
}

/** The name of the machine that a run ran on, which is this computer for one here. */
const machineOf = ({ on }: Ran) => on ?? ownNameOrOwn();

/** Says the lines that keepPictures gives back on stderr, and gives back how many characters they have. */
function sayPictures(lines: string[]): number {
  const text = lines.map((line) => `${line}\n`).join("");
  if (text !== "") process.stderr.write(text);
  return text.length;
}

/** Does what testThrough says, with what the tests print going to `output`. */
async function handIn(dispatcher: Dispatcher, folder: string, queue: string, { out, areas = [], shard, without = [], packages = [], pictures = false, joint, first = false, pinned, load, filesRan, queued }: Own, output: Output): Promise<Ran | null> {
  const since = Date.now();
  /** Which an older dispatcher passes over. */
  const told: Record<string, string> = queued === undefined ? {} : { split: queued.split, ...(pinned !== undefined ? {} : { wanted: String(queued.wanted), ...(queued.why === undefined ? {} : { why: queued.why }) }) };
  const of = pictures ? (joint?.of ?? codeOf(folder)) : undefined; // Right before it is packed, since the checkout can change while the run waits.
  const files = joint?.files ?? packed(folder);

  const stop = new AbortController();
  const { signal } = stop;
  const onStop = () => stop.abort();
  for (const name of STOPS) process.on(name, onStop);
  joint?.stop.addEventListener("abort", onStop);
  if (joint?.stop.aborted) onStop();
  let cpu: number | undefined;
  let tests = 0;
  let report = "";
  /** The load of the run, from a worker that notes it. */
  let loaded = undefined as string | undefined; // As code is below.
  /** When each of its test files that ended ran, from a worker that notes it. */
  let timed = undefined as string | undefined;
  /** What this start of the tests made of pictures. */
  let coming = collector();
  /** Whether the dispatcher that took the run knows pictures. Else its worker sends none, and what looks like one is only what the tests printed. An older worker gets no runs from one that does. */
  let brings = false;
  let on: string | undefined;
  let overdue = false;
  let counts: Counts = { passed: 0, failed: 0, total: 0 };
  const count = (now: Counts) => {
    counts = now;
    tests = counts.passed + counts.failed;
    if (joint !== undefined) joint.count(counts);
    else if (out === undefined || on === undefined) reportTests(folder, counts);
  };
  /** Shows what is written to what it gives back. Each start of the tests has its own, since a mark of the one before may have come only in part. */
  const shown = () => {
    const written = new PassThrough();
    show(written, { took: (times) => (cpu = cpuIn(times)), count, failed: (lines) => (report = lines), load: (lines) => (loaded = lines), files: (lines) => (timed = lines), ...(pictures ? coming.marks : {}) }, output);
    return written;
  };
  let printed = shown();
  /** What the tests write to stderr comes by itself, with no marks in it. Gives back false when whoever reads it is slower than the tests. */
  const errors = escapeReader();
  const printError = (text: string) => {
    if (output.file === undefined) return process.stderr.write(text, "latin1");
    writeSync(output.file, text, null, "latin1");
    return true;
  };
  let began = since;
  let code = null as number | null; // Or TypeScript takes it for null for good, as it doesn't see that follow sets it.
  const tested = (code: number) => ({ code, stopped: signal.aborted, on, waited: Math.floor((began - since) / 1000), seconds: Math.round((Date.now() - began) / 1000), cpu, tests, report, failed: counts.failed, overdue }); // Not counted in the checkout's own report, which other runs of a routine share.
  /** Says it on stderr, or in the run's file. */
  const say = (text: string) => {
    if (out === undefined) console.error(plain(text));
    else writeSync(out, `${plain(text)}\n`);
  };
  /** What hive notes of this run, for the Herdr panel, as it was last. */
  let doing = TO_RUN;
  const follow = async (line: Line) => {
    if ("waiting" in line) {
      if (out === undefined) console.error(WAITING);
      else writeSync(out, `${WAITING}\n`);
    } else if ("place" in line) {
      doing = inLine(line.place);
      if (joint !== undefined) joint.note(doing);
      else if (out === undefined) noteTests(folder, doing); // A routine's runs share a checkout, so none of them notes where it stands.
    } else if ("running" in line) {
      began = Date.now();
      on = line.on;
      doing = `running the tests on ${on ?? ownNameOrOwn()}`;
      if (joint !== undefined) joint.note(doing);
      else if (out === undefined) noteTests(folder, doing, areas);
      else if (on === undefined) noteIfPossible(folder, doing);
      const machine = on ?? ownName();
      say(`Running the tests ${machine === null ? "here" : `on ${machine}`}.`);
    } else if ("back" in line) {
      printed.end();
      await finished(printed, { signal });
      printError(errors.rest());
      output.startAnew();
      coming = collector();
      printed = shown();
      [cpu, tests, report, loaded, timed] = [undefined, 0, "", undefined, undefined]; // Of the run that was lost.
      doing = TO_RUN;
      if (joint !== undefined) {
        joint.note(doing);
        joint.count({ passed: 0, failed: 0, total: 0 });
      } else if (out === undefined) noteTests(folder, doing);
      say(line.back);
    } else if ("out" in line) {
      if (!printed.write(Buffer.from(line.out, "base64"))) await once(printed, "drain", { signal });
    } else if ("err" in line) {
      const said = errors.read(Buffer.from(line.err, "base64").toString("latin1"));
      if (!printError(said)) await once(process.stderr, "drain", { signal });
    } else if ("failed" in line) throw new HiveError(out !== undefined && joint === undefined && line.why ? line.why.join("\n") : line.failed); // The file of a routine's run that has no result isn't kept, so no one sees there what its workers said.
    else if ("code" in line) [code, overdue] = [line.code, line.overdue === true];
  };
  /** The run's id, once the dispatcher has said it, and how much of what there is to tell of it this has heard, in bytes. */
  let run: string | undefined;
  let heard = 0;
  const hear = async (answer: IncomingMessage) => {
    for await (const { line, size } of linesFrom(answer)) {
      await follow(line);
      heard += size;
    }
  };
  /** What this run needs the dispatcher to know, each as what an older one can't do, and the header by which one says that it knows it. */
  const needs: [cant: string, header: string][] = [
    ...(pinned !== undefined ? [["on the machine that an area is pinned to", PINNED] as [string, string]] : []),
    ...(without.length > 0 ? [["on the machine that an area is pinned to", WITHOUT] as [string, string]] : []), // Each of them is pinned.
    ...(areas.length > 0 ? [["by area", AREAS] as [string, string]] : []),
    ...(shard !== undefined ? [["in shards", SHARDS] as [string, string]] : []),
    ...(packages.length > 0 ? [["with the packages that the repo's hive.yaml names", PACKAGES] as [string, string]] : []),
  ];
  /** Cancels the run when the dispatcher that gave this answer would run all the tests in place of the areas, or of the shard, would give a pinned run to any machine, would leave no area out, or would have no packages installed. */
  const checkAreas = async (answer: IncomingMessage) => {
    const [cant] = needs.find(([, header]) => answer.headers[header] === undefined) ?? [];
    if (cant === undefined) return;
    answer.on("error", () => {}).destroy();
    const taken = run;
    run = undefined; // Or it would be cancelled twice, when another part has stopped this one meanwhile.
    if (taken !== undefined) await cancelRun(taken);
    throw new HiveError(`The dispatcher runs an older hive, which can't run the tests ${cant}. Start the dispatcher again, then run the tests again.`);
  };

  try {
    if (signal.aborted) return tested(1); // Another part, or whoever stopped hive test, stopped this one before it was handed in.
    let answer: IncomingMessage;
    try {
      const request = askDispatcher(dispatcher, "POST", "/runs", { queue, checkout: folder, ...(areas.length > 0 ? { areas: areas.join(" ") } : {}), ...(shard === undefined ? {} : { shard }), ...(without.length > 0 ? { without: without.join(" ") } : {}), ...(first ? { first: "yes" } : {}), ...(pinned === undefined ? {} : { pinned }), ...told }, signal);
      if (packages.length > 0) request.setHeader(PACKAGES, packages.join(" "));
      if (pictures) request.setHeader(PICTURES, "yes");
      request.end(files);
      [answer] = (await once(request, "response")) as [IncomingMessage];
    } catch {
      return signal.aborted ? tested(1) : null;
    }
    if (answer.statusCode !== 200) throw new HiveError(`The dispatcher didn't take the tests. ${await whyRefused(answer)}`);
    run = answer.headers["x-run"] as string | undefined;
    await checkAreas(answer);
    brings = pictures && answer.headers[PICTURES] === "yes";
    if (run !== undefined) joint?.taken();
    await hear(answer).catch(orBroken(signal));
    if (code === null && run === undefined) throw new HiveError("The dispatcher has ended, and so the tests were stopped. Run them again."); // It is of an older hive, which keeps no runs.

    while (code === null) {
      if (joint !== undefined) joint.note("waiting for the dispatcher");
      else if (out === undefined) noteTests(folder, "waiting for the dispatcher", areas);
      say("The dispatcher has stopped. Waiting for the dispatcher, since this run goes on once it is started again. Ctrl-C cancels the run.");
      const again = await comesBack(`/runs/${run}`, () => ({ from: String(heard) }), signal);
      if (again.statusCode === 404) throw new HiveError("The dispatcher runs again, but doesn't have this run any more. Run the tests again.");
      if (again.statusCode !== 200) throw new HiveError(`The dispatcher runs again, but can't go on with this run. ${await whyRefused(again)}`);
      await checkAreas(again);
      if (joint !== undefined) {
        joint.note(doing);
        joint.count(counts);
      } else if (out === undefined) {
        noteTests(folder, doing, areas);
        reportTests(folder, counts); // The tests may not say it again for long, and noting what it does has emptied the count.
      }
      say("The dispatcher runs again.");
      await hear(again).catch(orBroken(signal));
    }
  } catch (error) {
    if (!signal.aborted) throw error;
    if (run !== undefined) await cancelRun(run);
    return tested(1);
  } finally {
    for (const name of STOPS) process.off(name, onStop);
    joint?.stop.removeEventListener("abort", onStop);
    printed.end();
    printError(errors.rest());
    if (!signal.aborted || output.file !== undefined) await finished(printed); // A file holds nothing up, as whoever reads the output may, and is closed after this.
  }
  if (code === NOT_RUN) throw new HiveError("The tests couldn't be run."); // Why is printed already.
  if (loaded !== undefined) load?.(loaded);
  if (timed !== undefined) filesRan?.(timed);
  return { ...tested(code), ...(brings ? { pictures: { came: coming.all(), of: of! } } : {}) };
}

/** How long hive test, when it is stopped, tries to tell the dispatcher, in milliseconds. That cancels the run by itself after a while. */
const CANCELS = 2000;

/** Takes an error for a connection that broke, unless it is hive's own or `signal` made it. */
function orBroken(signal: AbortSignal): (error: unknown) => void {
  return (error) => {
    if (signal.aborted || error instanceof HiveError) throw error;
  };
}

async function whyRefused(answer: IncomingMessage): Promise<string> {
  const said = plain(Buffer.concat((await answer.toArray()) as Buffer[]).toString());
  return said === "" ? `It answered with ${answer.statusCode}.` : said;
}

/** Asks for `route` every second until there is a dispatcher on this computer that answers. It may have another port and token than the one before. */
async function comesBack(route: string, query: () => Record<string, string>, signal: AbortSignal): Promise<IncomingMessage> {
  for (;;) {
    await setTimeout(LOOK, undefined, { signal });
    try {
      const dispatcher = dispatcherHere();
      if (dispatcher === null) continue;
      const request = askDispatcher(dispatcher, "GET", route, query(), signal);
      request.end();
      return ((await once(request, "response")) as [IncomingMessage])[0];
    } catch {
      signal.throwIfAborted(); // Else it has ended again, or can't be asked just now.
    }
  }
}

/** Tells the dispatcher that no one wants the run any more. */
async function cancelRun(run: string): Promise<void> {
  try {
    const dispatcher = dispatcherHere();
    if (dispatcher === null) return; // The next one cancels it, as no one comes back for it.
    const request = askDispatcher(dispatcher, "DELETE", `/runs/${run}`, {}, AbortSignal.timeout(CANCELS));
    request.end();
    ((await once(request, "response")) as [IncomingMessage])[0].resume();
  } catch {
    // As above.
  }
}

/** Notes it as noteTests does, when that can be. Another run of the same checkout may be noting what it does just then, and the tests count for more than the note. */
function noteIfPossible(folder: string, doing: string, areas: string[] = []): void {
  try {
    noteTests(folder, doing, areas);
  } catch {
    // As above, or such as a disk that is full.
  }
}

/** Notes it as noteWait does, when that can be, since the tests count for more here too. When it can't, the panel can count one of a routine's runs too few or too many as waiting. */
function noteWaitIfPossible(folder: string, waits: boolean): void {
  try {
    noteWait(folder, waits);
  } catch {
    // Such as a disk that is full.
  }
}

/** What a run can have of its own: an open file for what it prints, and the areas that it runs, when that isn't all of them. */
interface Own {
  out?: number | undefined;
  areas?: string[] | undefined;
  /** For a shard of a run through the dispatcher: which it is, such as 2/4, of `areas`, or of all the tests. */
  shard?: string | undefined;
  /** For a run through the dispatcher: the areas that its tests are to leave out, since each is pinned and is a run of its own. */
  without?: string[] | undefined;
  /** For a run through the dispatcher: the apt packages that a rented machine is to install before its tests. */
  packages?: string[];
  /** Whether the pictures that its tests make come to the checkout, here or through the dispatcher. A routine's don't. */
  pictures?: boolean;
  /** For one of the parts that a run goes through the dispatcher as: what it shares with the others. */
  joint?: Joint;
  /** For a run through the dispatcher: whether it goes out before every run that waits and isn't so marked, but for one that is pinned to a machine there, as at a step with `x-tests: first`. */
  first?: boolean;
  /** For a run through the dispatcher: the only machine that it is to go to, as the repo's hive.yaml names it, or undefined for any. */
  pinned?: string | undefined;
  /** For a run through the dispatcher: what that is told of how the run was split. */
  queued?: Queued;
  /** For a routine's run, which keeps its load: is told that, as markReader gives it, once the run has ended, wherever it ran. A worker from before hive noted it gives none. */
  load?: ((lines: string) => void) | undefined;
  /** For a routine's run too: is told when each test file that ended ran, as markReader gives it, once the run has ended, when the tests report their files. */
  filesRan?: ((lines: string) => void) | undefined;
  /** For a run here with no dispatcher that is logged: is called right before its tests start, when it had to wait for its turn, as logTests has it. */
  waited?: (() => void) | undefined;
}

/**
 * Runs them here, with no dispatcher to wait for: those of some areas at once, and
 * all of them once it is their turn on this computer, as takeTurn says. Whoever
 * calls it has the checkout's own lock by then, so that no two runs wait for each
 * other. A run that waits says so, unless it is a routine's, and isn't noted as in
 * use.
 */
async function testNoted(folder: string, own: Own): Promise<Tested> {
  const run = () => noting(folder, () => testHere(folder, own));
  if (own.areas !== undefined && own.areas.length > 0) return run();
  const { free, turn } = await takeTurn((text) => {
    noteIfPossible(folder, TO_RUN); // In place of what the run before it, or the dispatcher that ended, has left there.
    noteWaitIfPossible(folder, true);
    if (own.out === undefined) console.error(plain(text));
  });
  try {
    noteWaitIfPossible(folder, false);
    if (turn !== undefined) own.waited?.();
    return { ...(await run()), turn };
  } finally {
    free();
  }
}

/**
 * Does `work`, which runs the tests of `folder` on this computer, and has that
 * noted as in use for the Herdr panel meanwhile. While another run has it noted,
 * this one goes on, and looks every second whether it can note it instead. The
 * tests count for more than the note, so they run without one when it can't be
 * saved.
 */
export async function noting<T>(folder: string, work: () => Promise<T>): Promise<T> {
  const began = new Date();
  let free: (() => void) | null = null;
  const note = () => {
    try {
      free ??= noteInUse(folder, began);
    } catch {
      // Such as a disk that is full.
    }
  };
  note();
  const again = setInterval(note, LOOK);
  try {
    return await work();
  } finally {
    clearInterval(again);
    try {
      (free as (() => void) | null)?.(); // TypeScript doesn't see that note sets it.
    } catch {
      // As above. No one takes the note of a process that has ended for one that counts.
    }
  }
}

/** Where what the tests print goes. */
interface Output {
  /** The open file for it. With none, it goes out as it comes. */
  file: number | undefined;
  /** For when the tests start again. Drops what they have printed, when that is kept until the run ends. */
  startAnew: () => void;
}

/** How a run ended, with the report of its tests, or the part of it on those that failed, and how many did. */
interface Ran extends Tested {
  report: string;
  failed: number;
  /** It was ended by the dispatcher's hour, or by overdue.sh, on a worker or here. */
  overdue?: boolean;
  /** What came back of the pictures that its tests made, and the code that they are of, for a run that asked for them. */
  pictures?: { came: Pictures; of: Of };
  /** How many characters hive said of those pictures. */
  said?: number;
}

/** What the parts of one run share: the checkout as it was packed, the code that it had then, where each says that the dispatcher has taken it, and notes what it does and how far its tests are, and what stops them all. */
interface Joint {
  files: Buffer;
  of: Of;
  taken: () => void;
  note: (doing: string) => void;
  count: (counts: Counts) => void;
  stop: AbortSignal;
}

/**
 * Does `run`, wherever that has the tests run, and sees to it that all they print
 * goes to the open file `out`, when there is one. After a run that failed, the
 * tests that did come last. With HIVE_FOR_AGENT, an agent reads what this prints,
 * and Claude Code shows it only some of a long run that failed. So the output is
 * then kept until the run ends, however it does, and the middle of it left out
 * when it is too long. None of it is shown when `run` gives back null, since the
 * tests then didn't run to their end and start again elsewhere.
 */
async function printing<R extends Ran | null>(folder: string, out: number | undefined, run: (output: Output) => Promise<R>): Promise<R> {
  const partOf = (ran: Ran | null) => (ran === null || ran.code === 0 ? "" : failedPart(ran.report, ran.failed));
  if (out !== undefined || process.env.HIVE_FOR_AGENT !== "yes") {
    const ran = await run({ file: out, startAnew: () => {} });
    if (out === undefined) process.stdout.write(partOf(ran));
    else writeSync(out, partOf(ran));
    return ran;
  }
  const name = fileOf(folder, OUTPUT);
  rmSync(name, { force: true }); // A hive that was killed may have left it.
  const file = openOwn(name, "a"); // One file for all of it, as in keepRun. Each write goes to its end, also after it was emptied.
  try {
    const ran = await run({ file, startAnew: () => ftruncateSync(file) }).catch((error: unknown) => {
      process.stdout.write(forAgent(readFileSync(name), "")); // It may say why.
      throw error;
    });
    if (ran !== null) process.stdout.write(ran.code === 0 ? readFileSync(name) : forAgent(readFileSync(name), partOf(ran), ran.said));
    return ran;
  } finally {
    closeSync(file);
    rmSync(name, { force: true });
  }
}

/** Runs them here. `out` is as in printing, and the rest as in Own. */
async function testHere(folder: string, { out, areas = [], load, filesRan, pictures = false }: Own): Promise<Tested> {
  return printing(folder, out, async ({ file }) => {
    const tested = await testInto(folder, file ?? "inherit", areas, pictures, load, filesRan);
    return withPictures(folder, { ...tested, report: readReport(folder), failed: countTests(folder).failed });
  });
}

/** The environment of what hive runs of the repo here: its tests, which can report in the file `report` and make pictures in the folder `pictures`, and its recipe changed, which has neither. Nor have a routine's tests that folder. It isn't told whether an agent runs it, or hive's own tests would run as if each were an agent's. Nor does it get a TEST_SHARD or a TEST_WITHOUT, since a run here is never split, or a HIVE_TESTS_PICTURES of hive's own environment. It gets none of hive's keys, since it could print them, nor the tokens for GitHub and Claude, since what it runs would use the human's accounts with them, though this process keeps both in its own environment, where code that means harm may read them, nor the hooks folder that hive sets for an agent's git, since it may make repos with hooks of their own. */
function testsEnv(report?: string, pictures?: string): NodeJS.ProcessEnv {
  return { ...withoutHooksEntry(keylessEnv()), GH_TOKEN: undefined, GITHUB_TOKEN: undefined, CLAUDE_CODE_OAUTH_TOKEN: undefined, ANTHROPIC_AUTH_TOKEN: undefined, HIVE_FOR_AGENT: undefined, TEST_SHARD: undefined, TEST_WITHOUT: undefined, HIVE_TESTS_PICTURES: pictures, HIVE_TESTS_REPORT: report };
}

/** Every repo runs its tests with just test, so hive needn't know how. They can report how far they are, and which failed, in the file that HIVE_TESTS_REPORT names. The rest of their environment is as testsEnv says. On a Mac, they run in hive's sandbox, as sandboxed says. With `load`, overdue.sh notes the load of the run in a file of git's folder that the tests can't write, as all of hive's there start alike, and `load` is told what it says once the run has ended by itself. It notes there when each test file ran too, and `filesRan` is told that. With `pictures`, they get a folder for those, which HIVE_TESTS_PICTURES names and which is gone when this ends. It is in the system's temporary folder, since the sandbox lets them write nothing of hive's in git's. What they made there is given back when the run ended by itself, or why there could be no such folder, without which they run all the same. While the folder is there, no signal ends this process, and one that comes once the tests have ended still stops the run. */
async function testInto(folder: string, out: number | "inherit", areas: string[], pictures: boolean, load?: (lines: string) => void, filesRan?: (lines: string) => void): Promise<Tested & Pick<Ran, "overdue" | "pictures">> {
  const { shell, script, done } = sandboxed(folder);
  const loadFile = load === undefined ? undefined : fileOf(folder, `hive-routine-load-${process.pid}.txt`);
  let made: string | undefined;
  let unmade: string | null = null;
  let signalled = false;
  const onStop = () => void (signalled = true);
  try {
    noteTests(folder, "running the tests", areas);
    const report = testsReport(folder);
    if (loadFile !== undefined) rmSync(loadFile, { force: true }); // A hive that was killed may have left it.
    const watch = await watchRun(out, "watch_run", report, loadFile ?? "");
    const of = pictures ? codeOf(folder) : undefined; // Right before the tests start, since they can change the checkout.
    if (pictures) {
      for (const signal of STOPS) process.on(signal, onStop); // From here on, hive waits for nothing until end listens too, which passes a signal on to the tests.
      try {
        made = mkdtempSync(path.join(tmpdir(), "hive-pictures-"));
      } catch (error) {
        unmade = saidBy(error); // The tests run all the same.
      }
    }
    const tests = spawn(shell, ["-c", script, "hive", ...areas], { cwd: folder, stdio: ["inherit", out, out, "pipe"], env: testsEnv(report, made) });
    watch.begin(tests);
    let times = "";
    tests.stdio[3]!.on("data", (chunk: Buffer) => (times += chunk));
    const tested = await end(tests, (signal) => stopUnder(tests, signal));
    const overdue = await watch.end();
    if (tested.code === 127 && times === "") throw new HiveError(NO_JUST);
    if (loadFile !== undefined && !tested.stopped && existsSync(loadFile)) markReader({ count: () => {}, load, files: filesRan }).read(readFileSync(loadFile));
    const stopped = tested.stopped || signalled;
    const came = of === undefined || stopped || overdue ? {} : { pictures: { came: made === undefined ? { taken: [], leftOut: [], more: 0, failed: unmade } : readPictures(made), of } };
    return { ...tested, stopped, overdue, code: overdue || stopped ? tested.code || 1 : tested.code, cpu: cpuIn(times), ...came };
  } finally {
    if (made !== undefined) removePictures(made);
    for (const signal of STOPS) process.off(signal, onStop);
    if (loadFile !== undefined) rmSync(loadFile, { force: true });
    done();
  }
}

/**
 * Has overdue.sh watch over a run here that is about to begin, from a process
 * group of its own, so that Ctrl-C doesn't reach it. `how` is the function there
 * that does, with its arguments: watch_run for the tests, with the file that they
 * report in and one for the load of the run, or "" for none, which has its mark once
 * this ends, and watch_limit for the repo's recipe changed, with its seconds.
 * `begin` tells it the run's shell. `end` is for when the run has ended, and
 * says whether overdue.sh ended it, once that has stopped all that was left.
 * `stop` has watch_limit stop the run now.
 * What it says goes to `out`, beside what the tests print.
 */
async function watchRun(out: number | "inherit" | "ignore", how: "watch_run" | "watch_limit", ...args: string[]): Promise<{ begin: (shell: ChildProcess) => void; stop: () => void; end: () => Promise<boolean> }> {
  const watcher = spawn("/bin/sh", ["-c", `${scriptText("overdue.sh")}\n${how} "$@"`, "hive", ...args], { stdio: ["pipe", "pipe", out], detached: true });
  const send = (signal: NodeJS.Signals) => {
    try {
      process.kill(-watcher.pid!, signal);
    } catch {
      // It has ended already.
    }
  };
  const exited = once(watcher, "exit") as Promise<[number | null]>;
  const [stdin, stdout] = [watcher.stdin!, watcher.stdout!]; // Both are pipes.
  stdin.on("error", () => {}); // It may have failed. The tests run all the same.
  stdout.resume();
  await once(stdout, "close"); // It has seen what was there before the run.
  return {
    begin: (shell) => stdin.end(`${shell.pid}\n`),
    stop: () => send("SIGUSR1"),
    end: async () => {
      send("SIGTERM");
      return (await exited)[0] === 1;
    },
  };
}

/** Sends the signal to what `shell` is running, which may be only about to start. */
function stopUnder(shell: ChildProcess, signal: NodeJS.Signals): void {
  if (shell.exitCode !== null || shell.signalCode !== null) return;
  const { status } = spawnSync("pkill", [`-${signal.slice("SIG".length)}`, "-P", String(shell.pid)]);
  if (status !== 0) void setTimeout(20).then(() => stopUnder(shell, signal));
}

/** What sandboxes the tests on a Mac. */
const SANDBOX = "/usr/bin/sandbox-exec";

/**
 * What sandbox.sh goes by that is the same wherever the tests run: the profile, the checkout of hive that the tests
 * aren't to write, the ssh-agent's socket, which they aren't to reach, as this process has it, since a worker gives
 * worker.sh no SSH_AUTH_SOCK, and what the agents' sandbox hides, which they aren't to read, one to a line. That is
 * as this process's environment has it, which runs on the machine that runs the tests, as a worker's does.
 */
export function sandboxSettings(): string {
  return `sandbox_profile=${quoted(scriptText("sandbox.sb"))}\nhive_checkout=${quoted(realpathSync(HIVE))}\nagent_socket=${quoted(process.env.SSH_AUTH_SOCK ?? "")}\nhidden_places=${quoted(hidden(process.env).join("\n"))}\n`;
}

/** Why hive test doesn't run the tests of the checkout of hive that it runs from. */
const OWN_CHECKOUT =
  "With no dispatcher, hive test can't run the tests of the checkout of hive that it runs from, since they would write its node_modules, which hive runs outside the sandbox. Start hive dispatcher, or run just test yourself.";

/** The file with which the owner of this computer lets the tests run where there is no sandbox for them. What it holds doesn't count. worker.sh names it too. */
export const unsandboxedFile = () => path.join(homedir(), ".hive/unsandboxed-tests");

/** Why hive test doesn't run the tests in the checkout where there is no sandbox for them, nor that file. */
const NO_SANDBOX = "This computer has no sandbox for the tests, so they would run with all your rights. To let them, make the file ~/.hive/unsandboxed-tests, then run them again.";

/** How a script that runs just in the checkout starts: with which shell and script, and what to call once it has ended. */
interface Sandboxed {
  shell: string;
  script: string;
  done: () => void;
}

/**
 * How `script`, which is MEASURED unless another is given, runs for the checkout
 * `folder`, as a worker does on its machine: in a sandbox of its own, on a Mac, where the tests can write only the
 * checkout, its git folders, the temporary ones, /dev and the package caches,
 * as sandbox.sh has them, and where they also can't write what of
 * git's folders could have git run a program, or that hive keeps, but for their
 * report; in the sandbox that this is in already, where no other can start; or
 * with none where there is no sandbox-exec and the owner has made unsandboxedFile.
 * Throws why where there is neither, when the sandbox can't
 * start otherwise, and in the checkout of hive that runs this, whose
 * node_modules hive's tests write. In its own, HIVE_SANDBOX names a file that it
 * hides, in a folder of its own until the run is done, as worker.sh has it. With
 * `onlyReads`, for a script that runs nothing of the repo, it needs no such file where
 * there is no sandbox-exec. On a Mac, the script can then write nothing in the
 * checkout, also when that is in
 * a temporary folder. So it runs in the checkout of hive that runs this too.
 * With `runsRepo` beside that, for a script that runs the repo's code but isn't to
 * write the checkout, it needs that file after all, and on a Mac the script can't
 * write the checkout's git folders either, wherever they are.
 */
function sandboxed(folder: string, { script = MEASURED, onlyReads = false, runsRepo = !onlyReads }: { script?: string; onlyReads?: boolean; runsRepo?: boolean } = {}): Sandboxed {
  const unsandboxed = { shell: "/bin/sh", script, done: () => {} };
  if (!existsSync(SANDBOX)) {
    if (runsRepo && !existsSync(unsandboxedFile())) throw new HiveError(NO_SANDBOX);
    return unsandboxed;
  }
  const marks = mkdtempSync(path.join(tmpdir(), "hive-sandbox-"));
  const done = () => rmSync(marks, { recursive: true, force: true });
  try {
    const mark = path.join(marks, "sealed");
    writeFileSync(mark, "", { mode: 0o600 });
    let [rules, writable] = [`deny ${folder}`, ""];
    if (runsRepo) {
      const folders = gitFolders(folder);
      const all = [...new Set([folders.top, folders.own, folders.shared])];
      if (onlyReads) rules = all.map((one) => `deny ${one}`).join("\n");
      else [rules, writable] = [gitRules(folder, folders), all.join("\n")];
    }
    const settings = `${sandboxSettings()}sandbox=${quoted(SANDBOX)}\nsealed=${quoted(mark)}\ngit_rules=${quoted(rules)}\nwritable=${quoted(writable)}\n${scriptText("sandbox.sh")}`;
    const chosen = spawnSync("/bin/bash", ["-c", `${settings}\nsandbox_kind && echo "$sandboxing" || { echo "$said" >&2; exit 1; }`], { cwd: folder, encoding: "utf8", env: keylessEnv() });
    if (chosen.status !== 0) throw new HiveError(`The sandbox for the tests can't start: ${chosen.stderr.trim() || `bash ended with ${chosen.status ?? chosen.signal}`}`);
    if (chosen.stdout.trim() === "sealed") {
      done();
      return unsandboxed;
    }
    if (!onlyReads && realpathSync(folder) === realpathSync(HIVE)) throw new HiveError(OWN_CHECKOUT);
    return { shell: "/bin/bash", script: `${settings}\nsandbox_args\nexport HIVE_SANDBOX=$sealed\nexec "$sandbox" "\${args[@]}" /bin/sh -c ${quoted(script)} hive "$@"`, done };
  } catch (error) {
    done();
    throw error;
  }
}

/** The top of a checkout, its own git folder and the shared one, by full paths. In the repo's main checkout, the two git folders are one. */
interface GitFolders {
  top: string;
  own: string;
  shared: string;
}

/** The folders of the checkout `folder` that its tests can write, besides the temporary ones and the caches, and that gitRules keeps some of from them. */
function gitFolders(folder: string): GitFolders {
  const [top = "", own = "", shared = ""] = git(folder, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir", "--git-common-dir").split("\n");
  return { top, own, shared };
}

/** The files that a worktree's git folder points at the shared one with, or at its own settings, and `FETCH_HEAD`, which a fetch in the worktree writes, also through a link. */
const POINTERS = ["commondir", "gitdir", "config.worktree", "FETCH_HEAD"];

/**
 * What the tests of `folder` can't write in git's folders, as sandbox.sh takes it.
 * Not git's settings and hooks, those of submodules too, nor what says where git
 * finds them: the other worktrees' git folders, those that are made later too, the
 * pointers of this one and of the main one, and its .git. Nor what a fetch of an
 * agent's writes outside the sandbox, where it would follow a link to any file of
 * the user's: FETCH_HEAD, and the reflogs of origin's branches. Nor any file of
 * hive's, which all start so, of this checkout or of all. Only the report of their run, where they say how far they are.
 */
function gitRules(folder: string, { top, own, shared }: GitFolders): string {
  // The main worktree's git folder is the shared one, so its own pointers are there, and git reads them in any git folder.
  const rules = ["config", "hooks", "worktrees", "modules", ...POINTERS].map((name) => `deny ${path.join(shared, name)}`);
  // A deny also keeps the folders above from being made, which a commit does in a repo with no reflogs yet. There, tests can still move a folder of theirs to where `logs` would be.
  const reflogs = path.join(shared, "logs", "refs");
  rules.push(`${existsSync(reflogs) ? "deny" : "deny-start"} ${path.join(reflogs, "remotes")}`);
  if (own !== shared) {
    const dotGit = path.join(top, ".git");
    if (lstatSync(dotGit, { throwIfNoEntry: false })?.isFile()) rules.push(`deny ${dotGit}`);
    rules.push(`allow ${own}`, ...["modules", ...POINTERS].map((name) => `deny ${path.join(own, name)}`), `deny-start ${path.join(own, "hive-")}`);
  }
  rules.push(`deny-start ${path.join(shared, "hive-")}`, `allow-file ${testsReport(folder)}`);
  return rules.join("\n");
}

/** The processor time of what a shell has run, in seconds, from what its times says last, such as 0m1.20s 0m0.35s. */
function cpuIn(times: string): number | undefined {
  const spent = [...times.matchAll(/(\d+)m([\d.,]+)s/g)].slice(-2).map(([, minutes, seconds]) => Number(minutes) * 60 + Number(seconds!.replace(",", ".")));
  return spent.length === 2 ? Number((spent[0]! + spent[1]!).toFixed(2)) : undefined;
}

/** What a run does that has `ahead` others before it. */
function inLine(ahead: number): string {
  return `${TO_RUN}, ${ahead === 0 ? "next" : nth(ahead + 1)} in line`;
}

/** Shows what tests print elsewhere, as it comes, or puts it in the file of `to`, and takes out the marks, and then each sequence that starts with an escape character, but for colours. */
function show(output: Readable, marks: Marks, to: Output): void {
  const print = (text: string) => {
    if (to.file === undefined) return process.stdout.write(text, "latin1");
    writeSync(to.file, text, null, "latin1");
    return true;
  };
  const count = (counts: Counts) => {
    try {
      marks.count(counts);
    } catch {
      // Such as a disk that is full. The tests count for more than how far they are.
    }
  };
  const { read, rest } = markReader({ ...marks, count });
  const escapes = escapeReader();
  output.on("data", (chunk: Buffer) => {
    if (print(escapes.read(read(chunk)))) return;
    output.pause(); // Whoever reads this is slower than the tests.
    process.stdout.once("drain", () => output.resume());
  });
  output.on("end", () => print(escapes.read(rest()) + escapes.rest())); // It was the tests' own after all.
  output.resume();
}

/** The text of one of the shell scripts that are beside this file. */
export function scriptText(name: string): string {
  return readFileSync(path.join(import.meta.dirname, name), "utf8");
}

/** What to give ssh to run `script` with bash on `machine`, for the Herdr panel to read how busy that is. The script goes whole, so nothing of hive has to be there. */
export function onMachine(machine: string, script: string): string[] {
  return [...SSH, "--", machine, `exec bash -c ${[script, "hive"].map(quoted).join(" ")}`];
}

/** The checkout as it stands, with what isn't committed and without what git ignores, as a gzipped tar. A link goes in as a link, and a file with a link above it doesn't go in, since tar would follow that, also out of the checkout. */
function pack(folder: string): Buffer {
  const options = { cwd: folder, maxBuffer: Infinity };
  const listed = gitRaw(folder, { maxBuffer: Infinity }, "ls-files", "-z", "--cached", "--others", "--exclude-standard");
  const inPlace = new Map([[".", true]]);
  /** Whether each folder above `file` in the checkout is there and is no link. Git counts a file behind a link as deleted. It looks from the top down, so that it never follows a link, which can lead to itself or to a folder that can't be entered. */
  const isInPlace = (file: string): boolean => {
    const above = path.dirname(file);
    if (!inPlace.has(above)) inPlace.set(above, isInPlace(above) && lstatSync(path.join(folder, above), { throwIfNoEntry: false })?.isDirectory() === true);
    return inPlace.get(above)!;
  };
  // Git lists a deleted file until that is committed, and one in conflict several times.
  const files = [...new Set(listed.split("\0"))].filter((file) => file !== "" && isInPlace(file) && lstatSync(path.join(folder, file), { throwIfNoEntry: false }));
  // Without these two, a Mac adds files and headers of its own, which Linux doesn't know.
  const env = { ...process.env, COPYFILE_DISABLE: "1" };
  return execFileSync("tar", ["--no-xattrs", "-czf", "-", "--null", "-T", "-"], { ...options, env, input: files.join("\0"), stdio: "pipe" });
}

/** Waits until the tests end. Whoever stops hive test stops the tests, which would otherwise go on with no one waiting for them. */
async function end(tests: ChildProcess, stop: (signal: NodeJS.Signals) => void): Promise<Tested> {
  const began = Date.now();
  let stopped = false;
  const onStop = (signal: NodeJS.Signals) => {
    stopped = true;
    stop(signal);
  };
  for (const signal of STOPS) process.on(signal, onStop);
  try {
    const [code] = (await once(tests, "close")) as [number | null]; // Unlike exit, it comes once all their output has.
    return { code: stopped ? code || 1 : (code ?? 1), stopped, seconds: Math.round((Date.now() - began) / 1000) };
  } finally {
    for (const signal of STOPS) process.off(signal, onStop);
  }
}
