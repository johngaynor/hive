// Starts hive: none
// The Autoscaler tile of hive-v3's Compute: what autoscaler.ts says that each level
// does, what it prints of that, of the level that holds, of the dispatcher and of
// what the scaler did, with no question to AWS, what level.ts sets and refuses, what
// spike.ts says, which Test balance's Spike runs, what the tile draws of it all, when
// it reads, how it sets the level that is picked, through level.ts, and the chat that
// its icons, on the row Rent refused and on each Refused line of the list, start about
// a refused rent.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { promisify } from "node:util";
import { levelRows } from "../../herdr/mods/hive/autoscaler.ts";
import { plain } from "../../src/plain.ts";
import { LEVELS } from "../../src/runner/figures.ts";
import { momentOf } from "../../src/runner/prices.ts";
import { OWN, dispatcherFile } from "../../src/runner/reach.ts";
import type { WorkerState } from "../../src/runner/reach.ts";
import { fakeAws } from "../fake-aws.ts";
import { setEnv } from "../fake-claude.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";
import { API, endReads, lookOf } from "./chat-icon.ts";

const ROOT = path.join(import.meta.dirname, "../..");

const worker = (name: string, price?: number): WorkerState => ({ name, state: "idle", why: null, since: 5, checkout: null, isConnected: true, ...(price === undefined ? {} : { rented: { price, since: 3, cost: 0.77 } }) });
/** What a dispatcher answers that has a machine of its own, one with no price, and one with each of `prices`. */
const having = (...prices: number[]) => ({ workers: [worker(OWN), worker("mini-1"), ...prices.map((price, i) => worker(`rent-${i + 1}`, price))], waiting: [], rentedCost: { today: 4.2, week: 11.05 }, cantRent: null, rentsEachShard: true });
const { rentedCost: _, cantRent: __, rentsEachShard: ___, ...OLDER } = having(0.5);
/** Of the five rented machines, two are busy, one of them switched off meanwhile, one is idle, one can't be reached and one is switched off. The other busy one isn't rented. */
const MIXED = {
  ...having(),
  waiting: ["/code/export", "/code/totals", "/code/login"],
  workers: [worker(OWN), worker("mini-1"), { ...worker("mini-2"), state: "busy" }, worker("rent-1", 0.5), { ...worker("rent-2", 0.5), state: "busy" }, { ...worker("rent-3", 0.5), state: "busy", isOff: true }, { ...worker("rent-4", 0.5), state: "unreachable", why: "It has gone." }, { ...worker("rent-5", 0.5), state: "off", isOff: true }],
};
const RENT_REFUSED = "No machine was rented as rent-5. AWS said:\n  hive-rent-arm64: You have requested more vCPU capacity than your current limit";
/** What autoscaler.ts prints of a dispatcher that runs, with no run that waits and no rented machine but for what `more` has. */
const running = (hour: number | null, more: object = {}) => ({ state: "running", hour, waiting: 0, busy: 0, idle: 0, why: null, ...more });
const NO_LEVEL = "~/.hive/dispatcher/rent-level has no level that hive knows. The levels are low, moderate, aggressive, max and off. Set one with hive rent level <level>.";
const ANSWERED_500 = "The dispatcher didn't say how its machines stand. It answered with 500.";
const ANSWERED_404 = "The dispatcher is of an older hive, so it can't say which machines run the tests. Stop it, then start it again.";
const FOLDER = "EISDIR: illegal operation on a directory, read";

const MINUTE = 60_000;
type Row = [level: string, rents: string, most: string, idle: string];
/** What each level does, as the table is to say it. */
const TABLE: Row[] = [
  ["off", "nothing", "0", "at once"],
  ["low", "each run or shard that waits 10 min", "5", "1 min"],
  ["moderate", "each run or shard that waits 5 min, or at once when 5 runs wait", "8", "1 min"],
  ["aggressive", "each waiting run or shard, plus 1 spare", "32", "1 min"],
  ["max", "nothing: all at once, for a set time", "32", "never"],
];
/** The same as autoscaler.ts prints it. */
const ROWS = TABLE.map(([level, rents, most, idle]) => ({ level, rents, most, idle, needsTime: level === "max" }));
/** The same with other words of the table at those levels, which are the three that go by the idle time and by how long a run waits unless others are given. */
const rowsWith = (words: Partial<(typeof ROWS)[number]>, levels = ["low", "moderate", "aggressive"]) => ROWS.map((row) => (levels.includes(row.level) ? { ...row, ...words } : row));
/** Those rows with a dispatcher of an older hive, which doesn't rent for each shard. */
const runsAlone = (rows: typeof ROWS) => rows.map((row) => ({ ...row, rents: row.rents.replace("run or shard", "run") }));
const RUNS_ALONE = runsAlone(ROWS);
/** The same while hive rent shards has a number, at the two levels at which a run has to wait. */
const WITH_SHARDS = ROWS.map((row) => ({ ...row, rents: row.rents.replace(/ 10 min$/, "$&, or at once for a shard of hive rent shards").replace(/ 5 runs wait$/, "$& or for a shard of hive rent shards") }));
/** The same for a hive with other figures. */
const CHANGED: Row[] = [
  ["off", "nothing", "0", "2 min"],
  ["low", "each waiting run or shard", "6", "at once"],
  ["moderate", "each run or shard that waits 4 min, or at once when 7 runs wait, plus 1 spare", "9", "never"],
  ["aggressive", "each run or shard that waits 1 min, plus 2 spares", "40", "15 min"],
  ["max", "nothing: all at once, for a set time", "50", "20 min"],
];
const OTHER: typeof LEVELS = {
  low: { ...LEVELS.low, most: 6, idle: 0, wait: 0 },
  moderate: { ...LEVELS.moderate, most: 9, spares: 1, idle: Infinity, wait: 4 * MINUTE, burst: 7 },
  aggressive: { ...LEVELS.aggressive, most: 40, spares: 2, idle: 15 * MINUTE, wait: MINUTE },
  max: { ...LEVELS.max, most: 50, idle: 20 * MINUTE },
  off: { ...LEVELS.off, idle: 2 * MINUTE },
};
for (const [what, levels, rows] of [["hive's levels", LEVELS, TABLE], ["levels with other figures", OTHER, CHANGED]] as const) {
  test(`autoscaler.ts says in words what each level does, off first, from ${what}`, () => {
    assert.deepEqual(levelRows(levels).map(({ level, rents, most, idle }) => [level, rents, most, idle]), rows);
  });
}

test("autoscaler.ts says that a level needs a time by what LEVELS has, and not by its name", () => {
  const levels = { ...LEVELS, low: { ...LEVELS.low, holds: true }, max: { ...LEVELS.max, holds: false } };
  assert.deepEqual(levelRows(levels).filter(({ needsTime }) => needsTime).map(({ level }) => level), ["low"]);
});

/** A home folder of its own with a dispatcher's folder, in which no dispatcher runs. Its name has a control character, which is in why the level can't be read. */
function homeAlone(t: TestContext): void {
  const home = mkdtempSync(path.join(tmpdir(), "hive-\u001bhome-"));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  mkdirSync(path.dirname(dispatcherFile("rent-level")), { recursive: true });
}

/** What autoscaler.ts prints. Not by execFileSync, since a fake dispatcher answers from this process. */
async function printed(): Promise<string> {
  const { stdout } = await promisify(execFile)(process.execPath, [path.join(ROOT, "herdr/mods/hive/autoscaler.ts")], { timeout: 60_000, killSignal: "SIGKILL" });
  return stdout;
}

const asFile = (lines: object[]) => lines.map((line) => `${JSON.stringify(line)}\n`).join("");
/** What scaler.jsonl has of each kind, the oldest first, and one of a kind that the tile doesn't know. */
const KINDS = asFile([
  { time: "2026-12-22T14:05:41.000Z", did: "level", from: "low", to: "moderate", why: "you set it, from now on" },
  { time: "2026-12-22T14:21:02.000Z", did: "rented", machines: ["rent-15", "rent-16"], why: "2 runs waited, with 6 of 8 rented" },
  { time: "2026-12-22T14:22:00.000Z", did: "kept", machines: ["rent-4"], why: "a run waits" },
  { time: "2026-12-22T15:02:17.000Z", did: "gave-back", machines: ["rent-15"], why: "idle for 1 min, with no run waiting" },
  { time: "2026-12-22T17:05:47.000Z", did: "refused", machines: [], why: "AWS said:\n  \u001bno" },
]);
const KINDS_SAID = [
  { time: "2026-12-22T17:05:47.000Z", did: "refused", what: "", why: "AWS said:\n  ␛no" },
  { time: "2026-12-22T15:02:17.000Z", did: "gave-back", what: "rent-15", why: "idle for 1 min, with no run waiting" },
  { time: "2026-12-22T14:21:02.000Z", did: "rented", what: "rent-15, rent-16", why: "2 runs waited, with 6 of 8 rented" },
  { time: "2026-12-22T14:05:41.000Z", did: "level", what: "low → moderate", why: "you set it, from now on" },
];

/** Each row is the file with the level, or null for none, what the dispatcher answers, or 500 for an error, or 404 for one of a hive so old that it can't say how its machines stand, or null when none runs, and what autoscaler.ts prints beside what each level does, with ~ for the test's home folder. `scaler` is what scaler.jsonl has, or null for a folder in its place. With none there is no such file, and no line. `idle` is what the file of the idle time has, `figures` that of the figures that are set, or a folder in its place, and `shards` that of what hive rent shards is set to, in the same way, and what each level does is in what is printed then. */
const PRINTS: [what: string, file: string | null, dispatcher: object | 500 | 404 | null, prints: object, scaler?: string | null, idle?: string, figures?: string, shards?: string][] = [
  ["a level with no end, and the sum of the prices", "moderate\n", having(0.5, 0.25), { level: { level: "moderate", until: null }, dispatcher: running(0.75, { idle: 2 }) }],
  ["how many runs wait, and how many of the rented machines alone have a run and are idle", "low\n", MIXED, { level: { level: "low", until: null }, dispatcher: running(2.5, { waiting: 3, busy: 2, idle: 1 }) }],
  ["why a rent was refused", "low\n", { ...having(0.5), renting: { rented: 1, why: RENT_REFUSED } }, { level: { level: "low", until: null }, dispatcher: running(0.5, { idle: 1, why: RENT_REFUSED }) }],
  ["until when a level for a while holds", "low 2099-12-22T10:32:00.000Z\noff\n", having(), { level: { level: "low", until: "22 Dec 16:02" }, dispatcher: running(0) }],
  ["the last level once the one for a while is over", "low 2020-12-22T10:32:00.000Z\nmoderate\n", having(), { level: { level: "moderate", until: null }, dispatcher: running(0) }],
  ["off when no level was set", null, having(), { level: { level: "off", until: null }, dispatcher: running(0) }],
  ["the level while no dispatcher runs", "low\n", null, { level: { level: "low", until: null }, dispatcher: { state: "off" } }],
  ["why the level can't be read, beside the dispatcher", "fast\n", having(0.5), { level: { level: null, problem: NO_LEVEL }, dispatcher: running(0.5, { idle: 1 }) }],
  ["why the dispatcher can't answer, beside the level", "low\n", 500, { level: { level: "low", until: null }, dispatcher: { state: "unknown", problem: ANSWERED_500 } }],
  ["only how many runs wait from a dispatcher of an older hive, which doesn't say which machines are rented", "low\n", { ...OLDER, waiting: ["/code/export"] }, { levels: RUNS_ALONE, level: { level: "low", until: null }, dispatcher: running(null, { waiting: 1, busy: null, idle: null }) }],
  ["a sign for each control character", "fast\n", null, { level: { level: null, problem: NO_LEVEL }, dispatcher: { state: "off" } }],
  ["what the scaler did of the four kinds, the newest first, while no dispatcher runs", "low\n", null, { level: { level: "low", until: null }, dispatcher: { state: "off" }, did: { lines: KINDS_SAID } }, KINDS],
  ["why what the scaler did can't be read, beside the level and the dispatcher", "low\n", having(0.5), { level: { level: "low", until: null }, dispatcher: running(0.5, { idle: 1 }), did: { lines: [], problem: FOLDER } }, null],
  ["the time of rent-idle at low, moderate and aggressive", "low\n", null, { levels: rowsWith({ idle: "5 min" }), level: { level: "low", until: null }, dispatcher: { state: "off" } }, undefined, "5\n"],
  ["the idle time that is set at low, at low alone", "moderate\n", null, { levels: rowsWith({ idle: "5 min" }, ["low"]), level: { level: "moderate", until: null }, dispatcher: { state: "off" } }, undefined, undefined, '{"low":{"idle":5}}\n'],
  ["a dash for an idle time that can't be told, beside the level", "low\n", null, { levels: rowsWith({ idle: "–" }), level: { level: "low", until: null }, dispatcher: { state: "off" } }, undefined, "61\n"],
  ["a dash for an idle time that can't be told, beside the one that is set at low", "low\n", null, { levels: rowsWith({ idle: "–" }).map((row) => (row.level === "low" ? { ...row, idle: "5 min" } : row)), level: { level: "low", until: null }, dispatcher: { state: "off" } }, undefined, "61\n", '{"low":{"idle":5}}\n'],
  ["the 3 minutes that are set for a run to wait at low, while another level holds", "moderate\n", null, { levels: rowsWith({ rents: "each run or shard that waits 3 min" }, ["low"]), level: { level: "moderate", until: null }, dispatcher: { state: "off" } }, undefined, undefined, '{"low":{"wait":3}}\n'],
  ["the 1 minute that is set for a run to wait at low", "low\n", null, { levels: rowsWith({ rents: "each run or shard that waits 1 min" }, ["low"]), level: { level: "low", until: null }, dispatcher: { state: "off" } }, undefined, undefined, '{"low":{"wait":1}}\n'],
  ["each waiting run or shard at low when 0 minutes are set there", "low\n", null, { levels: rowsWith({ rents: "each waiting run or shard" }, ["low"]), level: { level: "low", until: null }, dispatcher: { state: "off" } }, undefined, undefined, '{"low":{"wait":0}}\n'],
  ...([
    ["the 4 runs that are set as the burst at low", "low", { burst: 4 }, "each run or shard that waits 10 min, or at once when 4 runs wait"],
    ["no burst at moderate when never is set there", "moderate", { burst: "never" }, "each run or shard that waits 5 min"],
    ["no burst at aggressive when 4 runs are set there and no run has to wait", "aggressive", { burst: 4 }, "each waiting run or shard, plus 1 spare"],
    ["the 4 runs and the 3 minutes that are set at aggressive, beside its spare", "aggressive", { burst: 4, wait: 3 }, "each run or shard that waits 3 min, or at once when 4 runs wait, plus 1 spare"],
    ["the 2 spares that are set at low", "low", { spares: 2 }, "each run or shard that waits 10 min, plus 2 spares"],
  ] as const).map(([what, level, figures, rents]): (typeof PRINTS)[number] => [what, "low\n", null, { levels: rowsWith({ rents }, [level]), level: { level: "low", until: null }, dispatcher: { state: "off" } }, undefined, undefined, JSON.stringify({ [level]: figures })]),
  ["the 10 machines that are set at most at low and at max", "low\n", null, { levels: rowsWith({ most: "10" }, ["low", "max"]), level: { level: "low", until: null }, dispatcher: { state: "off" } }, undefined, undefined, '{"low":{"most":10},"max":{"most":10}}\n'],
  ...([
    ["a figure that is set isn't allowed", '{"low":{"wait":61}}\n'],
    ["the file of the figures can't be read", "a folder"],
  ] as const).map(([why, figures]): (typeof PRINTS)[number] => [`a dash for what a machine is rented for, for how many are at most, also at max, and for the idle time when ${why}, whatever rent-idle has`, "low\n", null, { levels: rowsWith({ rents: "–", idle: "–", most: "–" }).map((row) => (row.level === "max" ? { ...row, most: "–" } : row)), level: { level: "low", until: null }, dispatcher: { state: "off" } }, undefined, "5\n", figures]),
  ...([
    ["that a shard of hive rent shards waits at no level while that has a number", WITH_SHARDS, "8\n"],
    ["that a shard of hive rent shards waits at no level, beside a spare that is set at moderate and a time at aggressive, while that has a number", WITH_SHARDS.map((row) => ({ ...row, rents: row.rents.replace(/ 5 runs wait .*$/, "$&, plus 1 spare").replace("each waiting run or shard", "each run or shard that waits 3 min, or at once for a shard of hive rent shards") })), "8\n", '{"moderate":{"spares":1},"aggressive":{"wait":3}}\n'],
    ["nothing of the shards while hive rent shards is off", ROWS, "off\n"],
    ["nothing of the shards while the file of hive rent shards can't be understood, since no run goes by it then", ROWS, "soon\n"],
    ["nothing of the shards while the file of hive rent shards can't be read, since no run goes by it then", ROWS, "a folder"],
  ] as [string, typeof ROWS, string, string?][]).map(([what, levels, shards, figures]): (typeof PRINTS)[number] => [what, "low\n", null, { levels, level: { level: "low", until: null }, dispatcher: { state: "off" } }, undefined, undefined, figures, shards]),
  ...([
    ["that a shard of hive rent shards waits at no level with a dispatcher that rents for each of them", having(), WITH_SHARDS, running(0)],
    ["that a shard of hive rent shards waits at no level with a dispatcher that can't answer", 500, WITH_SHARDS, { state: "unknown", problem: ANSWERED_500 }],
    ["that a shard of hive rent shards waits at no level with a dispatcher that can't rent now", { ...having(), renting: { rented: 0, why: RENT_REFUSED }, cantRent: RENT_REFUSED }, WITH_SHARDS, running(0, { why: RENT_REFUSED })],
    ["nothing of the shards with a dispatcher of an older hive, which rents for none of them by itself", { ...having(), cantRent: undefined, rentsEachShard: undefined }, RUNS_ALONE, running(0)],
    ["only the shards of hive rent shards with a dispatcher of an older hive, which rents for no other shard by itself", { ...having(), rentsEachShard: undefined }, runsAlone(WITH_SHARDS), running(0)],
    ["nothing of the shards with a dispatcher of a hive so old that it can't say how its machines stand", 404, RUNS_ALONE, { state: "unknown", problem: ANSWERED_404 }],
  ] as [string, object | 500 | 404, typeof ROWS, object][]).map(([what, answers, levels, dispatcher]): (typeof PRINTS)[number] => [what, "low\n", answers, { levels, level: { level: "low", until: null }, dispatcher }, undefined, undefined, undefined, "8\n"]),
];
for (const [what, file, dispatcher, prints, scaler, idle, figures, shards] of PRINTS) {
  test(`autoscaler.ts prints ${what}, and doesn't call aws`, async (t) => {
    if (dispatcher !== null) await fakeDispatcher(t, (to) => to.writeHead(typeof dispatcher === "number" ? dispatcher : 200).end(JSON.stringify(typeof dispatcher === "number" ? {} : dispatcher)));
    else homeAlone(t);
    if (file !== null) writeFileSync(dispatcherFile("rent-level"), file);
    if (scaler === null) mkdirSync(dispatcherFile("scaler.jsonl"));
    else if (scaler !== undefined) writeFileSync(dispatcherFile("scaler.jsonl"), scaler);
    if (idle !== undefined) writeFileSync(dispatcherFile("rent-idle"), idle);
    if (figures === "a folder") mkdirSync(dispatcherFile("rent-figures.json"));
    else if (figures !== undefined) writeFileSync(dispatcherFile("rent-figures.json"), figures);
    if (shards === "a folder") mkdirSync(dispatcherFile("rent-shards"));
    else if (shards !== undefined) writeFileSync(dispatcherFile("rent-shards"), shards);
    setEnv(t, "TZ", "Asia/Kolkata");
    const called = fakeAws(t, "never");
    const stdout = await printed();
    assert.deepEqual(JSON.parse(stdout.replaceAll(plain(process.env.HOME!), "~")), { levels: ROWS, did: { lines: [] }, ...prints });
    assert.equal(called().length, 0);
  });
}

/** What hive says that a level does, by its name. */
const DOES: Record<string, string> = {
  low: ": the dispatcher rents a machine for each run or shard that has waited 10 minutes, 5 at most, and gives each back after 1 minute with no run. A run or shard that no busy machine could take doesn't wait.",
  max: ": the dispatcher rents 32 machines at once, on spot only, and gives none back for being idle.",
};
/** Each row is what level.ts is given while moderate holds, and for how long that level then holds, with null for no end, or why it is refused. `figures` is what the file of the figures that are set has, or a folder in its place. */
const SETS: [args: string[], gives: number | null | string, figures?: string][] = [
  [["low"], null],
  [["low", "30m"], 30 * MINUTE],
  [["low", "1h"], 60 * MINUTE],
  [["low", "2h"], 120 * MINUTE],
  [["low", "4h"], 240 * MINUTE],
  [["max", "2h"], 120 * MINUTE],
  [["max", "10m"], 10 * MINUTE],
  [["low", "3h"], "A level can be set for 10m, 30m, 1h, 2h or 4h here, and not for 3h."],
  [["fast"], "There is no level called fast. The levels are low, moderate, aggressive, max and off."],
  [["\u001b[31mfast"], "There is no level called ␛[31mfast. The levels are low, moderate, aggressive, max and off."],
  [["max"], "Max holds 32 machines, at about $4.20 an hour, so it needs a time."],
  [["max"], "Max holds 10 machines, at about $1.31 an hour, so it needs a time.", '{"low":{"most":9},"max":{"most":10}}'],
  [["max"], "Max needs a time.", '{"low":{"wait":61}}'],
  [["max"], "Max needs a time.", "a folder"],
  [[], "Give a level, and a time or none, as in low 2h."],
  [["low", "2h", "more"], "Give a level, and a time or none, as in low 2h."],
];
for (const [args, gives, figures] of SETS) {
  test(`level.ts ${typeof gives === "string" ? "refuses" : "sets"} ${JSON.stringify(args)}${figures === undefined ? "" : ` while the file of the figures ${figures === "a folder" ? "can't be read" : `has ${figures}`}`}, and says ${typeof gives === "string" ? "why" : "what the level does"}`, async (t) => {
    homeAlone(t);
    const called = fakeAws(t, "never");
    const file = dispatcherFile("rent-level");
    writeFileSync(file, "moderate\n");
    if (figures === "a folder") mkdirSync(dispatcherFile("rent-figures.json"));
    else if (figures !== undefined) writeFileSync(dispatcherFile("rent-figures.json"), figures);
    const before = Date.now();
    const { code = 0, stdout, stderr } = await promisify(execFile)(process.execPath, [path.join(ROOT, "herdr/mods/hive/level.ts"), ...args], { timeout: 60_000, killSignal: "SIGKILL" }).catch((error) => error);
    const after = Date.now();
    const kept = readFileSync(file, "utf8");
    assert.equal(called().length, 0);
    if (typeof gives === "string") return assert.deepEqual([code, stdout, stderr, kept], [1, "", `${gives}\n`, "moderate\n"]);
    const [level] = args;
    let until = "";
    if (gives === null) assert.equal(kept, `${level}\n`);
    else {
      const ends = Date.parse(new RegExp(`^${level} (\\S+)\\nmoderate\\n$`).exec(kept)?.[1] ?? assert.fail(kept));
      assert.ok(ends >= before + gives && ends <= after + gives, kept);
      until = ` until ${momentOf(ends)}, and then moderate`;
    }
    assert.deepEqual([code, stdout, stderr], [0, `The level is ${level}${until}${DOES[level!]}\nNo dispatcher is running, so this counts once one runs.\n`, ""]);
  });
}

/** Each row is what the level's file has, how spike.ts then ends, and what it says, with ~ for the test's home folder, whose name has a control character: on stdout when it asks for a spike, and else on stderr. rent-spike.test.ts has every way in which hive refuses one. */
const SPIKES: [level: string, code: number, says: string][] = [
  ["low", 0, "Asked the dispatcher to rent up to 32 machines. The level stays low, which gives each back after 1 minute with no run.\n"],
  ["off", 1, "The level is off, which gives each machine back as soon as it has no run, so a spike would rent for nothing. Set another level with hive rent level, then spike again.\n"],
  ["fast", 1, `${NO_LEVEL}\n`],
];
for (const [level, code, says] of SPIKES) {
  test(`spike.ts ${code === 0 ? "asks the dispatcher for a spike" : "is refused, and says why"}, as hive rent spike, while the level's file has ${level}`, async (t) => {
    await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ ...having(), renting: { rented: 0, why: null } })));
    const home = path.join(process.env.HOME!, "\u001bhome");
    symlinkSync(process.env.HOME!, home); // The same folder, by a name with a control character.
    setEnv(t, "HOME", home);
    writeFileSync(dispatcherFile("rent-level"), `${level}\n`);
    const { code: ended = 0, stdout, stderr } = await promisify(execFile)(process.execPath, [path.join(ROOT, "herdr/mods/hive/spike.ts")], { timeout: 60_000, killSignal: "SIGKILL" }).catch((error) => error);
    assert.deepEqual([ended, ...[stdout, stderr].map((text) => text.replaceAll(plain(home), "~"))], code === 0 ? [0, says, ""] : [1, "", says]);
    assert.equal(existsSync(dispatcherFile("rent-spike")), code === 0);
    assert.equal(readFileSync(dispatcherFile("rent-level"), "utf8"), `${level}\n`, "the level stays");
  });
}

/** The node with that id, in `node` or anything in it. */
const nodeOf = (node: any, id: string): any => (node.id === id ? node : (node.children ?? []).map((child: any) => nodeOf(child, id)).find(Boolean));

/** The layout hive-v3 with that view of its two showing. */
function v3(view: "overview" | "compute") {
  const layout = JSON.parse(readFileSync(path.join(ROOT, "herdr/layouts/hive-v3.json"), "utf8"));
  nodeOf(layout, "v3-views").active = `v3-${view}`;
  return layout;
}

/** The tile as the layout has it, in a world of its own with that layout on. */
async function tile(layout: object) {
  fakeHerdr();
  (globalThis as any).window = { paint_path: (_path: object, color: string) => ({ size_full: () => ({ kids: [], painted: color }) }) }; // Herdr's own, for the light that is unknown.
  newWorld({ layout, props: { part: "autoscaler" } });
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const start = context();
  const view: any = new Hive();
  view.init({}, start);
  /** Draws the tile, with a `cx` that a read which that starts goes on with. */
  const see = (cx = context()) => drawn(view.render(cx));
  const answer = async (said: object) => {
    world.reads.shift()(said);
    await new Promise(setImmediate);
  };
  /** Ends what was started last. */
  const endLast = async (said: object) => {
    world.reads.pop()(said);
    await new Promise(setImmediate);
  };
  return { see, answer, endLast, timers: start.timers };
}

/** How autoscaler.ts ends when it prints `data` beside what each level does, in which the scaler did nothing unless it says so. */
const says = (data: object) => ({ code: 0, stdout: JSON.stringify({ levels: ROWS, did: { lines: [] }, ...data }), stderr: "" });
const MODERATE = { level: "moderate", until: null };
type Text = [text: string, color: string];
const TITLE: Text = ["Autoscaler", "foreground"];
const HOLDS: Text[] = [["Moderate", "accent"], ["from now on", "muted"]];
const RUNNING: Text = ["Running", "ansi2"];
const costs = (sum: string): Text[] => [[sum, "foreground"], ["an hour now", "muted"]];
/** The section Now, with the figures of its three cells, just after a read. */
const now = (waiting: string, busy: string, idle: string): Text[] => [["Now", "dim"], ["looked 0s ago", "dim"], [waiting, "blocked"], ["runs wait", "muted"], [busy, "accent"], ["with a run", "muted"], [idle, "foreground"], ["idle", "muted"]];
const START = 1_000_000_000_000;
const DID: Text = ["What it did, and why", "dim"];
const NOTHING: Text[] = [DID, ["Nothing yet.", "dim"]];
/** How the light is drawn: its fill, the colour of its border, and that of the diamond in it, each null for none. */
type Light = [fill: string | null, edge: string | null, diamond: string | null];
const ON: Light = ["ansi2", null, null];
const HOLLOW: Light = [null, "muted", null];
const DIAMOND: Light = [null, null, "ansi1"];
/** A time of January 5, on this computer's clock, as hive notes it. */
const at = (hour: number, minute: number, second: number) => new Date(2026, 0, 5, hour, minute, second).toISOString();
const SPARE = { time: at(14, 21, 2), did: "rented", what: "rent-15", why: "a spare, with 9 of 32 rented" };
const SPARE_DRAWN: Text[] = [["14:21:02", "dim"], ["Rented", "accent"], ["rent-15", "foreground"], ["a spare, with 9 of 32 rented", "muted"]];

/** All that the section Level says while no time is picked, with the row of the level `marked` in the colour of a filled one. */
const section = (marked: string): Text[] => [
  ...["Level", "Level", "Rents a machine for", "Most", "Idle for"].map((text): Text => [text, "dim"]),
  ...TABLE.flatMap(([level, rents, most, idle]): Text[] => {
    const name = `${level[0]!.toUpperCase()}${level.slice(1)}`;
    if (level === marked) return [name, rents, most, idle].map((text) => [text, "background"]);
    return [[name, "foreground"], [rents, "muted"], [most, "foreground"], [idle, "muted"]];
  }),
  ["Holds", "muted"], ["now on", "background"], ["30m", "muted"], ["1h", "muted"], ["2h", "muted"], ["4h", "muted"], ["Set", "foreground"],
];

/** Each row is how autoscaler.ts ended, all that the tile says then but for the section Level, with the colour of each, how the light is drawn, or null for none, the tooltips of the end and of the light, or null, and the level whose row is marked, or "none", or null when there are no rows. The section comes before Now. */
const DRAWN: [what: string, said: object, texts: Text[], light: Light | null, tips: [until: string | null, state: string | null], marked: string | null][] = [
  ["a level has no end, runs wait, machines are rented, and the scaler did nothing", says({ level: MODERATE, dispatcher: running(0.357 + 1, { waiting: 9, busy: 5, idle: 1 }) }), [TITLE, ...HOLDS, RUNNING, ...costs("$1.36"), ...now("9", "5", "1"), ...NOTHING], ON, [null, null], "moderate"],
  ["a level is set for a while, and none is rented", says({ level: { level: "low", until: "22 Dec 16:02" }, dispatcher: running(0) }), [TITLE, ["Low", "accent"], ["until 16:02", "muted"], RUNNING, ...costs("$0.00"), ...now("0", "0", "0"), ...NOTHING], ON, ["until 22 Dec 16:02", null], "low"],
  ["no dispatcher runs, and the scaler did something before", says({ level: MODERATE, dispatcher: { state: "off" }, did: { lines: [SPARE] } }), [TITLE, ...HOLDS, ["Not running", "muted"], ...costs("–"), ...now("–", "–", "–"), DID, ...SPARE_DRAWN], HOLLOW, [null, null], "moderate"],
  ["the dispatcher is of an older hive, which doesn't say which machines are rented", says({ level: MODERATE, dispatcher: running(null, { waiting: 4, busy: null, idle: null }) }), [TITLE, ...HOLDS, RUNNING, ...costs("–"), ...now("4", "–", "–"), ...NOTHING], ON, [null, null], "moderate"],
  ["the dispatcher can't answer", says({ level: MODERATE, dispatcher: { state: "unknown", problem: ANSWERED_500 } }), [TITLE, ...HOLDS, ["Unknown", "ansi1"], ...costs("–"), ...now("–", "–", "–"), ...NOTHING], DIAMOND, [null, ANSWERED_500], "moderate"],
  ["the level can't be read", says({ level: { level: null, problem: NO_LEVEL }, dispatcher: running(0.5, { idle: 1 }) }), [TITLE, ["–", "accent"], RUNNING, ...costs("$0.50"), [NO_LEVEL, "ansi1"], ...now("0", "0", "1"), ...NOTHING], ON, [null, null], "none"],
  ["what the scaler did can't be read", says({ level: MODERATE, dispatcher: running(0.5, { idle: 1 }), did: { lines: [], problem: FOLDER } }), [TITLE, ...HOLDS, RUNNING, ...costs("$0.50"), ...now("0", "0", "1"), DID, [FOLDER, "ansi1"]], ON, [null, null], "moderate"],
  ["autoscaler.ts fails", { code: 1, stdout: "", stderr: "file:///level.ts:1\n\nError: it broke\n    at readLevels" }, [TITLE, ["it broke", "ansi1"]], null, [null, null], null],
  ["autoscaler.ts ends without a word", { code: 137, stdout: "", stderr: "" }, [TITLE, ["node ended with 137", "ansi1"]], null, [null, null], null],
];
for (const [what, said, texts, light, tips, marked] of DRAWN) {
  test(`the Autoscaler tile says only what is so now, in the frame of the other tiles, when ${what}`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: START });
    const { see, answer, timers } = await tile(v3("compute"));
    const all = () => see().texts.map(({ text, color }) => [text, color]);
    assert.deepEqual(all(), [TITLE, ["Looking…", "muted"]]);
    await answer(says({ level: { level: "max", until: "1 Jan 09:07" }, dispatcher: running(7) }));
    const cx = context();
    timers[0]!.tick(cx);
    await answer(said);
    assert.equal(cx.later.notified, 1, "Herdr is asked to draw it again");
    const before = texts.findIndex(([text]) => text === "Now");
    assert.deepEqual(all(), marked === null ? texts : [...texts.slice(0, before), ...section(marked), ...texts.slice(before)]);
    const { ids } = see();
    // Any name that isn't there reads as a method of the kit's.
    const its = (el: any, name: string) => (el !== undefined && name in el ? el[name] : null);
    const drawnLight = ids.get("autoscaler-light");
    assert.deepEqual(drawnLight === undefined ? null : [its(drawnLight, "fill"), its(drawnLight, "edge"), its(drawnLight.kids[0], "painted")], light);
    assert.deepEqual(["autoscaler-until", "autoscaler-state"].map((id) => its(ids.get(id), "tip")), tips);
    const looks = TABLE.map(([level]) => [its(ids.get(`autoscaler-level-${level}`), "fill"), its(ids.get(`autoscaler-rents-${level}`), "tip")]);
    assert.deepEqual(looks, TABLE.map(([level, rents]) => [level === marked ? "foreground" : null, marked === null ? null : rents]), "only the row of the level that holds is filled, and each has the whole of what it rents for in a tooltip");
    if (light !== null) assert.ok(ids.get("autoscaler-level").textSize > ids.get("autoscaler-title").textSize, "the level is in large letters");
    assert.deepEqual([ids.get("tile").edge, ids.get("tile").corner], ["border", 8]);
  });
}

test("each line of the Autoscaler tile's list has its time, what was done in its colour, the machines or the levels, and the reason on one line, cut to fit with the whole of it in its tooltip, and only a Refused line ends in a chat icon, which is muted", async () => {
  const { see, answer } = await tile(v3("compute"));
  world.spaces = [API];
  see();
  const REFUSED = "hive can't reach AWS:\n  Unable to locate credentials.";
  await answer(says({ level: MODERATE, dispatcher: running(0), did: { lines: [
    { time: at(14, 21, 2), did: "rented", what: "rent-15, rent-16", why: "2 runs waited, with 6 of 8 rented" },
    { time: at(14, 12, 11), did: "refused", what: "", why: REFUSED },
    { time: at(9, 2, 48), did: "gave-back", what: "rent-2", why: "idle for 1 min, with no run waiting" },
    { time: new Date(2025, 11, 30, 23, 58, 20).toISOString(), did: "level", what: "low → moderate", why: "you set it, for 2h" },
  ] } }));
  const { ids } = see();
  const rows = [0, 1, 2, 3].map((i) => drawn(ids.get(`autoscaler-did-${i}`)).texts.map(({ text, color }) => [text, color]));
  assert.deepEqual(rows, [
    [["14:21:02", "dim"], ["Rented", "accent"], ["rent-15, rent-16", "foreground"], ["2 runs waited, with 6 of 8 rented", "muted"]],
    [["14:12:11", "dim"], ["Refused", "ansi1"], ["hive can't reach AWS: Unable to locate credentials.", "muted"]],
    [["09:02:48", "dim"], ["Gave back", "foreground"], ["rent-2", "foreground"], ["idle for 1 min, with no run waiting", "muted"]],
    [["23:58:20", "dim"], ["Level", "accent"], ["low → moderate", "foreground"], ["you set it, for 2h", "muted"]],
  ]);
  const cutOf = (id: string) => [ids.get(id).cut, ids.get(id).tip];
  assert.deepEqual([cutOf("autoscaler-did-what-0"), cutOf("autoscaler-did-why-1")], [[true, "rent-15, rent-16"], [true, REFUSED]]);
  assert.deepEqual([...ids.keys()].filter((id) => /^autoscaler-did-chat-/.test(id)), ["autoscaler-did-chat-1"]);
  assert.equal(ids.get("autoscaler-did-1").kids.at(-1), ids.get("autoscaler-did-chat-1"), "at the right end of its line");
  assert.deepEqual(lookOf(ids.get("autoscaler-did-chat-1")), ["muted", "foreground", true, true, LOOK]);
});

test("the Autoscaler tile lists the newest 200 of 250 lines, the newest first whatever their order in the file, in a list that scrolls in the height that is left", async (t) => {
  homeAlone(t);
  const line = (second: number, why: string) => ({ time: new Date(Date.UTC(2026, 11, 22, 14) + second * 1000).toISOString(), did: "rented", machines: ["rent-1"], why });
  const lines = Array.from({ length: 248 }, (_, i) => line((i * 97) % 248, `second ${(i * 97) % 248}`)); // Each second once, since 97 and 248 share no factor.
  lines.splice(40, 0, line(300, "the earlier in the file"));
  lines.splice(200, 0, line(300, "the later in the file"));
  writeFileSync(dispatcherFile("scaler.jsonl"), asFile(lines));
  const stdout = await printed();
  const { see, answer } = await tile(v3("compute"));
  see();
  await answer({ code: 0, stdout, stderr: "" });
  const { ids } = see();
  const rows = ids.get("autoscaler-did-rows").kids;
  assert.deepEqual(rows.map((row: any) => drawn(row).texts.at(-1)!.text), ["the later in the file", "the earlier in the file", ...Array.from({ length: 198 }, (_, i) => `second ${247 - i}`)]);
  // Any name that isn't there reads as a method of the kit's.
  const has = (el: any, ...names: string[]) => Object.fromEntries(names.filter((name) => name in el).map((name) => [name, el[name]]));
  const fits = (id: string) => has(ids.get(id), "grows", "leastHigh", "scrollsY");
  const { leastHigh: least, ...list } = fits("autoscaler-did");
  assert.deepEqual({ body: fits("autoscaler-body"), list, rows: fits("autoscaler-did-rows"), shrink: rows.filter((row: any) => !("fixed" in row)).length }, {
    body: { grows: true, leastHigh: 0, scrollsY: true }, // As high as the tile has room for, and not as what it holds, so that it scrolls in a low window.
    list: { grows: true }, // All the height that is left in a tall one.
    rows: { grows: true, leastHigh: 0, scrollsY: true },
    shrink: 0, // Or they would all be squeezed in, with nothing to scroll.
  });
  assert.ok(least >= 3 * rows[0].high, "in a low window the list keeps room for a few lines");
});

test("the samples of the Autoscaler tile are as wide as the layout has it, and have a refused rent, in the row and in the list alone, with its chat icon, with a dimmed one and with one whose chat couldn't start", async () => {
  const layout = v3("compute");
  await tile(layout); // main.js goes first, as in Herdr, since its files import each other.
  const { chatSamples, samples } = await import("../../herdr/mods/hive/autoscaler-tile.js");
  const { px } = nodeOf(layout, "v3-autoscaler").size;
  /** The colours of the icon of the row and of those in the list, and whether it says why a chat couldn't start, of each sample that has an icon. */
  const icons = (all: any[]) => {
    assert.deepEqual(all.map(({ wide }) => wide), all.map(() => px));
    return all.map((sample) => drawn(sample).ids).map((ids) => {
      const inList = [...ids].filter(([id]) => /^autoscaler-did-chat-/.test(id)).map(([, icon]) => icon.color);
      return [ids.get("autoscaler-refused-chat")?.color ?? null, inList, ids.has("autoscaler-chat-why")];
    }).filter(([row, inList]) => row !== null || inList.length > 0);
  };
  const usual = icons(samples(THEME));
  assert.deepEqual(usual.filter(([row]) => row !== null), [["ansi1", [], false]]);
  assert.deepEqual(usual.find(([row]) => row === null), [null, ["muted"], false]);
  assert.deepEqual(icons(chatSamples(THEME)), [["dim", [], false], ["ansi1", [], true], [null, ["dim"], false], [null, ["muted"], true]]);
});

test("the Autoscaler tile is drawn again after the first read, and then only when what it read has changed", async () => {
  const { see, answer, timers } = await tile(v3("compute"));
  const first = context();
  see(first);
  await answer(says({ level: MODERATE, dispatcher: running(0) }));
  assert.equal(first.later.notified, 1, "or it would stay at Looking…");
  const cx = context();
  timers[0]!.tick(cx);
  await answer(says({ level: MODERATE, dispatcher: running(0) }));
  assert.equal(cx.later.notified, 0);
  timers[0]!.tick(cx);
  await answer(says({ level: MODERATE, dispatcher: running(0.5) }));
  assert.equal(cx.later.notified, 1);
  timers[0]!.tick(cx);
  await answer(says({ level: MODERATE, dispatcher: running(0.5), did: { lines: [SPARE] } }));
  assert.equal(cx.later.notified, 2);
});

test("the Autoscaler tile says how long ago it last read, which goes on between two reads, only while it can be seen", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  const { see, answer, timers } = await tile(v3("compute"));
  const GOOD = says({ level: MODERATE, dispatcher: running(0) });
  /** How often the timer that draws has Herdr draw the tile, `ms` after the start. */
  const drawnAt = (ms: number) => {
    t.mock.timers.setTime(START + ms);
    const cx = context();
    timers[2]!.tick(cx);
    return cx.notified;
  };
  const looked = () => see().texts.map(({ text }) => text).filter((text) => text.startsWith("looked "));
  see();
  assert.equal(drawnAt(2000), 0, "nothing was read yet");
  await answer(GOOD);
  assert.deepEqual(looked(), ["looked 0s ago"], "since the read has ended, not since it began");
  assert.equal(drawnAt(10_000), 1);
  assert.deepEqual(looked(), ["looked 8s ago"]);
  assert.equal(world.asked.length, 1, "without a read");
  timers[0]!.tick(context());
  assert.deepEqual(looked(), ["looked 8s ago"], "the read hasn't ended");
  await answer(GOOD);
  assert.equal(drawnAt(10_000), 1);
  assert.deepEqual(looked(), ["looked 0s ago"], "also when it read the same");
  world.visible = false;
  assert.equal(drawnAt(12_000), 0, "the window is hidden");
  world.visible = true;
  world.layout = v3("overview");
  assert.equal(drawnAt(14_000), 0, "another view shows");
  world.layout = v3("compute");
  assert.equal(drawnAt(16_000), 1);
  for (const dispatcher of [{ state: "off" }, { state: "unknown", problem: ANSWERED_500 }]) {
    timers[0]!.tick(context());
    await answer(says({ level: MODERATE, dispatcher }));
    assert.deepEqual(looked(), ["looked 0s ago"]);
    assert.equal(drawnAt(Date.now() - START + 4000), 1, `it goes on too when the dispatcher is ${dispatcher.state}`);
    assert.deepEqual(looked(), ["looked 4s ago"]);
  }
  timers[0]!.tick(context());
  await answer({ code: 1, stdout: "", stderr: "" });
  assert.equal(drawnAt(26_000), 0, "it couldn't read, so it says no time");
});

test("the Autoscaler tile says in red the whole reason why a rent was refused, on as many lines as it needs, only while there is one", async () => {
  const { see, answer, timers } = await tile(v3("compute"));
  see();
  await answer(says({ level: MODERATE, dispatcher: running(0.5, { idle: 1, why: RENT_REFUSED }) }));
  const { texts, ids } = see();
  assert.deepEqual(texts.slice(-5).map(({ text, color }) => [text, color]), [["idle", "muted"], ["Rent refused", "ansi1"], [RENT_REFUSED.replace("\n  ", " "), "foreground"], ...NOTHING], "between the cells and the list, with its line break as a space");
  assert.equal(ids.get("autoscaler-refused-edge").edge, "ansi1");
  assert.deepEqual([ids.get("autoscaler-refused-tint")?.fill, ids.get("autoscaler-refused-tint")?.alpha], ["ansi1", 0.05]);
  // Any name that isn't there reads as a method of the kit's.
  const has = (id: string, ...names: string[]) => Object.fromEntries(names.filter((name) => name in ids.get(id)).map((name) => [name, ids.get(id)[name]]));
  assert.deepEqual(has("autoscaler-refused-why", "cut", "clips", "high", "mostHigh", "tip", "grows", "leastWide"), { grows: true, leastWide: 0 }, "it wraps in the width that is left, with nothing cut and no tooltip");
  assert.deepEqual(has("autoscaler-refused", "fromStart", "middled", "high", "mostHigh", "clips", "holds", "fixed"), { fromStart: true, holds: true, fixed: true }, "as high as its lines, also in a low window, with the rest beside the first of them");
  for (const id of ["autoscaler-refused-tint", "autoscaler-refused-edge"]) assert.deepEqual(has(id, "apartFromFlow", "whole", "high"), { apartFromFlow: true, whole: true }, `${id} covers the whole row`);
  timers[0]!.tick(context());
  await answer(says({ level: MODERATE, dispatcher: running(0.5, { idle: 1 }) }));
  assert.equal(see().ids.has("autoscaler-refused"), false);
});

/** What the chat icon of a refused rent says when a click on it starts a chat. */
const LOOK = "Look into this in a chat";

/** A line of the list on a refused rent, as autoscaler.ts prints it. */
const REFUSAL = { time: at(14, 12, 11), did: "refused", what: "rent-5", why: RENT_REFUSED };

/** The tile once it has read `why` a rent is refused, or null for none, and the `lines` of the list, in the Herdr space `API`. Each read ends in its place in `world.reads`, and not taken out of it as `answer` does, since `endReads` counts them as `world.asked` does. */
async function refusing(why: string | null = RENT_REFUSED, lines: object[] = []) {
  const { see, timers } = await tile(v3("compute"));
  world.spaces = [API];
  const el = (id: string) => see().ids.get(`autoscaler-${id}`);
  /** Ends the read that was started last, which gives that reason, or null for none, and those lines. */
  const reads = async (why: string | null, lines: object[] = []) => {
    world.reads.at(-1)(says({ level: MODERATE, dispatcher: running(0.5, { idle: 1, why }), did: { lines } }));
    await new Promise(setImmediate);
  };
  see();
  await reads(why, lines);
  /** Clicks the icon of the row, or the one with that id, and gives the number of the first read of the chat that this starts, for endReads. */
  const click = (id = "refused-chat") => {
    const from = world.asked.length;
    el(id).click({}, context());
    return from;
  };
  /** Sets a level, which level.ts then goes on with. */
  const setLevel = () => {
    for (const id of ["level-low", "set"]) el(id).click({}, context());
  };
  const clickable = () => [...see().ids].filter(([, element]) => "click" in element).map(([id]) => id);
  return { timers, el, reads, click, setLevel, clickable };
}

/** Each row is whether level.ts runs meanwhile, when nothing else in the tile takes a click. */
for (const isSetting of [false, true]) {
  test(`a click on the red chat icon at the right end of the row Rent refused starts one chat in the folder of the Herdr space, whose first message has the whole reason on one line${isSetting ? ", also while level.ts runs" : ""}`, async () => {
    const { el, click, setLevel, clickable } = await refusing();
    if (isSetting) {
      setLevel();
      assert.deepEqual(clickable(), ["autoscaler-refused-chat"]);
    }
    const end = el("refused").kids.at(-1);
    assert.deepEqual([end.kids.map((kid: any) => kid.elementId), end.high, end.middled, end.fixed], [["autoscaler-refused-chat"], el("refused").kids[2].high, true, true], "beside the first line of the reason, as the diamond is");
    assert.deepEqual(lookOf(el("refused-chat")), ["ansi1", "foreground", true, true, LOOK]);

    const from = click();
    click();
    assert.deepEqual(world.asked.slice(from).map(([, [file]]: [string, string[]]) => path.basename(file!)), ["cards.ts", "chat-account.ts"], "the second click, while the chat starts, starts none");
    await endReads(from);
    assert.equal(world.hcs.length, 1);
    const [args] = world.hcs[0];
    assert.deepEqual(args.slice(4, 8), ["--cwd", "/code/api", "--label", "hive.chat=/code/api"]);
    assert.deepEqual(args.slice(-2), ["Look into the refused rent: No machine was rented as rent-5. AWS said: hive-rent-arm64: You have requested more vCPU capacity than your current limit", ""], "its first message, and no account's folder");
    assert.deepEqual(world.kept["hive-chats"], { "/code/api": "t1" }, "it is picked in the Chat section");
  });
}

/** A Refused line that is newer than those of LINE_CHATS, with another machine and reason. */
const NEWER = { time: "2026-12-26T09:30:40.000Z", did: "refused", what: "rent-90412", why: "hive can't reach AWS." };
/** Each row is a Refused line under NEWER, with its time in UTC, what the chat's first message then starts with, in the time of Kolkata, and whether level.ts runs meanwhile. */
const LINE_CHATS: [what: string, line: { time: string; what: string }, first: string, isSetting: boolean][] = [
  ["a machine, whose day in UTC is the one before", { time: "2026-12-25T20:51:02.000Z", what: "rent-48213" }, "Look into the refused rent of rent-48213 at 2026-12-26 02:21:02: ", false],
  ["no machine, on a day and in a month of one digit", { time: "2026-01-05T03:35:07.000Z", what: "" }, "Look into the refused rent at 2026-01-05 09:05:07: ", false],
  ["a machine, also while level.ts runs", { time: "2026-12-26T08:51:02.000Z", what: "rent-48213" }, "Look into the refused rent of rent-48213 at 2026-12-26 14:21:02: ", true],
];
for (const [what, line, first, isSetting] of LINE_CHATS) {
  test(`a click on the chat icon of a Refused line with ${what}, starts a chat whose first message has the local date and time, the machine if there is one, and the whole reason on one line, and not those of a newer Refused line`, async (t) => {
    setEnv(t, "TZ", "Asia/Kolkata");
    const { click, setLevel, clickable } = await refusing(null, [NEWER, SPARE, { ...REFUSAL, ...line }]);
    if (isSetting) {
      setLevel();
      assert.deepEqual(clickable(), ["autoscaler-did-chat-0", "autoscaler-did-chat-2"]);
    }
    await endReads(click("did-chat-2"));
    assert.equal(world.hcs.length, 1);
    const [args] = world.hcs[0];
    assert.deepEqual(args.slice(4, 8), ["--cwd", "/code/api", "--label", "hive.chat=/code/api"]);
    assert.equal(args.at(-2), `${first}No machine was rented as rent-5. AWS said: hive-rent-arm64: You have requested more vCPU capacity than your current limit`);
    assert.deepEqual(world.kept["hive-chats"], { "/code/api": "t1" }, "it is picked in the Chat section");
  });
}

// Each row is why no chat can start, the Herdr spaces that there are then, and what the icons say.
for (const [what, spaces, why] of [
  ["with no Herdr space open", [{ ...API, active: false }], "Open a space to chat in it."],
  ["in a Herdr space on another computer", [{ ...API, machine: "you@mini-1" }], "Chats run only on this computer, and this space is on another one."],
] as [string, object[], string][]) {
  test(`${what}, the chat icons of the row Rent refused and of a Refused line are dimmed, say why when you point at them, and take no click`, async () => {
    const { el } = await refusing(RENT_REFUSED, [REFUSAL]);
    world.spaces = spaces;
    for (const id of ["refused-chat", "did-chat-0"]) assert.deepEqual(lookOf(el(id)), ["dim", null, false, false, why], id);
  });
}

test("when the chat about a refused rent can't start, the Autoscaler tile says why in red right under the cells, while the row Rent refused or a Refused line is there, until a chat starts", async () => {
  const { timers, el, reads, click } = await refusing();
  /** The ids of what is from the cells to the list, and the texts of the line, or null for none. */
  const now = () => {
    const ids = el("body").kids.map((kid: any) => ("elementId" in kid ? kid.elementId.replace("autoscaler-", "") : null));
    return [ids.slice(ids.indexOf("cells") + 1, ids.indexOf("did")), el("chat-why") === undefined ? null : drawn(el("chat-why")).texts];
  };
  const usual = [["refused"], null];
  assert.deepEqual(now(), usual);

  world.hcEnds = { code: 1, stdout: "", stderr: "no room\n" };
  await endReads(click());
  const failed = [["chat-why", "refused"], [{ text: "Couldn't start a chat: no room", color: "ansi1" }]];
  assert.deepEqual(now(), failed);

  timers[0]!.tick(context());
  await reads(null, [SPARE, { ...SPARE, did: "gave-back" }, { ...SPARE, did: "level", what: "low → moderate" }]);
  assert.deepEqual(now(), [[], null], "with neither, also with a line of each other kind, there is no icon that could start the next chat");
  timers[0]!.tick(context());
  await reads("hive can't reach AWS.");
  assert.deepEqual(now(), failed, "it is back with the next reason");

  world.hcEnds = null;
  const from = click();
  assert.deepEqual(now(), failed, "after a click whose chat hasn't started yet");
  await endReads(from);
  assert.equal(world.hcs.length, 2);
  assert.deepEqual(now(), usual);

  timers[0]!.tick(context());
  await reads(null, [SPARE, REFUSAL]);
  assert.deepEqual(now(), [[], null]);
  world.hcEnds = { code: 1, stdout: "", stderr: "no room\n" };
  await endReads(click("did-chat-1"));
  assert.deepEqual(now(), [["chat-why"], failed[1]], "in the same place while only the list has an icon");
  world.hcEnds = null;
  await endReads(click("did-chat-1"));
  assert.equal(world.hcs.length, 4);
  assert.deepEqual(now(), [[], null]);
});

test("the Autoscaler tile reads as Compute comes on and then every 15 seconds,but not while Overview shows or the window is hidden", async () => {
  const { see, answer, timers } = await tile(v3("overview"));
  assert.deepEqual(timers.map(({ ms }: { ms: number }) => ms), [15_000, 440, 2000], "the second is for the square of Set and the third only draws it again, and neither reads");
  const tick = () => timers[0]!.tick(context());
  const GOOD = says({ level: MODERATE, dispatcher: running(0) });
  const asked = () => world.asked.length;
  see();
  tick();
  assert.equal(asked(), 0, "Overview shows");
  world.layout = v3("compute");
  see();
  see();
  assert.deepEqual(world.asked, [["node", ["/home/herdr/mods/hive/autoscaler.ts"]]], "Compute has come on");
  tick();
  assert.equal(asked(), 1, "it waits for the read that goes on");
  await answer(GOOD);
  see();
  assert.equal(asked(), 1, "it only draws again");
  tick();
  assert.equal(asked(), 2);
  await answer(GOOD);
  world.visible = false;
  tick();
  assert.equal(asked(), 2, "the window is hidden");
  world.visible = true;
  tick();
  assert.equal(asked(), 3);
  await answer(GOOD);
  world.layout = v3("overview");
  see();
  tick();
  assert.equal(asked(), 3, "another view shows");
  world.layout = v3("compute");
  see();
  assert.equal(asked(), 4, "Compute has come on again");
});

const TIMES = ["now", "30m", "1h", "2h", "4h"];
type Holding = { level: string; until: string | null } | null;
/** What autoscaler.ts prints while that level holds, or with none that can be read, with a dispatcher that runs or none. */
const holding = (level: Holding, isRunning = true) => says({ level: level ?? { level: null, problem: NO_LEVEL }, dispatcher: isRunning ? running(0.5) : { state: "off" } });
const LOW = { level: "low", until: null };
const LOW_FOR_NOW = { level: "low", until: "22 Dec 16:02" };
const MAX_FOR_NOW = { level: "max", until: "22 Dec 16:02" };

/** The tile once it has read `said`, with clicks on what is in it, by the end of its id, such as level-low, time-30m or set. */
async function setting(said: object) {
  const it = await tile(v3("compute"));
  it.see();
  await it.answer(said);
  const has = (el: any, name: string) => (el !== undefined && name in el ? el[name] : null); // Any name that isn't there reads as a method of the kit's.
  const el = (id: string) => it.see().ids.get(`autoscaler-${id}`);
  const clickable = () => [...it.see().ids].filter(([, element]) => "click" in element).map(([id]) => id.replace("autoscaler-", ""));
  /** The level and the time that are filled. */
  const marked = () => [TABLE.map(([level]) => `level-${level}`), TIMES.map((time) => `time-${time}`)].map((ids) => ids.filter((id) => has(el(id), "fill") === "foreground").join());
  /** Runs what a click on an element does, as it was drawn then. */
  const run = (element: any) => {
    const cx = context();
    element.click({}, cx);
    cx.open = false; // The call has returned, as it does before level.ts ends.
    return cx;
  };
  const click = (id: string) => run(el(id));
  const texts = (id: string) => (el(id) === undefined ? null : drawn(el(id)).texts.map(({ text }) => text).join(" "));
  /** The words in red under the row, or null for none. */
  const why = () => (el("why") === undefined ? null : [texts("why"), el("why").color]);
  /** What level.ts was run with, each time. */
  const sets = () => world.asked.filter(([, [script]]: [string, string[]]) => script!.endsWith("/level.ts"));
  /** The background that the pointer lays over Set, or null for none. */
  const lit = () => has(el("set").kids[0], "hovered")?.({ bg: (color: string) => color }) ?? null;
  return { ...it, has, el, clickable, marked, run, click, texts, why, sets, lit };
}
const DONE = { code: 0, stdout: "The level is set.\n", stderr: "" };

/** Each row is the level that holds, or null for none that can be read, what is clicked, the level and the time that are then marked, and what a click on Set gives level.ts, or null when Set is dimmed. */
const PICKS: [holds: Holding, clicks: string[], marked: [level: string, time: string], args: string[] | null][] = [
  [MODERATE, [], ["level-moderate", "time-now"], null],
  [MODERATE, ["level-low"], ["level-low", "time-now"], ["low"]],
  [MODERATE, ["level-low", "level-moderate"], ["level-moderate", "time-now"], null],
  [MODERATE, ["time-30m"], ["level-moderate", "time-30m"], ["moderate", "30m"]],
  [MODERATE, ["time-30m", "time-now"], ["level-moderate", "time-now"], null],
  [MODERATE, ["level-low", "time-30m"], ["level-low", "time-30m"], ["low", "30m"]],
  [MODERATE, ["time-1h", "level-off"], ["level-off", "time-1h"], ["off", "1h"]],
  [MODERATE, ["level-aggressive", "time-2h"], ["level-aggressive", "time-2h"], ["aggressive", "2h"]],
  [MODERATE, ["level-max", "time-4h"], ["level-max", "time-4h"], ["max", "4h"]],
  [LOW_FOR_NOW, [], ["level-low", "time-now"], ["low"]],
  [LOW_FOR_NOW, ["level-off"], ["level-off", "time-now"], ["off"]],
  [LOW_FOR_NOW, ["time-2h"], ["level-low", "time-2h"], ["low", "2h"]],
  [MAX_FOR_NOW, [], ["level-max", "time-now"], null],
  [null, [], ["", "time-now"], null],
  [null, ["time-30m"], ["", "time-30m"], null],
  [null, ["level-low"], ["level-low", "time-now"], ["low"]],
];
for (const [holds, clicks, marked, args] of PICKS) {
  test(`Set of the Autoscaler tile ${args === null ? "is dimmed" : `runs level.ts with ${args.join(" ")}`} with ${clicks.join(" and ") || "nothing"} clicked while ${holds?.level ?? "no known level"} holds${holds?.until ? " for a while" : ""}`, async () => {
    const it = await setting(holding(holds));
    for (const id of clicks) assert.equal(it.click(id).notified, 1, "it is drawn again");
    assert.deepEqual(it.marked(), marked);
    assert.deepEqual([it.texts("set"), it.has(it.el("set"), "alpha"), it.clickable().includes("set")], args === null ? ["Set", 0.45, false] : ["Set", null, true]);
    assert.equal(it.lit(), args === null ? null : "hover", "only a Set that takes a click lightens under the pointer");
    assert.deepEqual([it.el("set"), it.el("set").kids[0]].map((el) => [it.has(el, "spans"), it.has(el, "centred")]), [[null, null], [null, null]], "it is as wide as its label");
    if (args !== null) it.click("set");
    assert.deepEqual(it.sets(), args === null ? [] : [["node", ["/home/herdr/mods/hive/level.ts", ...args]]]);
  });
}

test("the marked row of the Autoscaler tile follows the level that holds until one is picked", async () => {
  const it = await setting(holding(MODERATE));
  const reads = async (level: Holding) => {
    it.timers[0]!.tick(context());
    await it.answer(holding(level));
    return it.marked()[0];
  };
  assert.equal(await reads(LOW), "level-low");
  it.click("level-off");
  assert.equal(await reads(MODERATE), "level-off");
});

/** Each row is whether a dispatcher runs. */
for (const isRunning of [true, false]) {
  test(`while level.ts runs with ${isRunning ? "a" : "no"} dispatcher, nothing in the Autoscaler tile takes a click, and then the tile reads the new level at once and the picks are forgotten`, async () => {
    const it = await setting(holding(MODERATE, isRunning));
    it.click("level-low");
    it.click("time-30m");
    const { ids: before } = it.see(); // As they were drawn before the click.
    const set = it.click("set");
    assert.equal(set.notified, 1);
    assert.deepEqual([it.texts("set"), it.clickable(), it.lit()], ["Setting…", [], null]);
    const waits = [...TABLE.map(([level]) => `level-${level}`), ...TIMES.map((time) => `time-${time}`)];
    assert.deepEqual(waits.map((id) => it.has(it.el(id), "alpha")), waits.map(() => 0.45));
    for (const id of ["autoscaler-level-off", "autoscaler-time-2h", "autoscaler-set"]) it.run(before.get(id));
    assert.deepEqual([it.sets().length, it.marked()], [1, ["level-low", "time-30m"]]);

    const asked = world.asked.length;
    await it.endLast(DONE);
    assert.deepEqual(world.asked.slice(asked), [["node", ["/home/herdr/mods/hive/autoscaler.ts"]]], "with no tick of the timer");
    assert.equal(set.later.notified, 1, "it is drawn again, whatever the read then gives");
    assert.deepEqual([it.texts("set"), it.marked()], ["Set", ["level-moderate", "time-now"]]);
    await it.endLast(holding(LOW_FOR_NOW, isRunning));
    assert.deepEqual([it.texts("level"), it.texts("until"), it.marked(), it.why()], ["Low", "until 16:02", ["level-low", "time-now"], null]);
  });
}

/** Each row is whether the old read began before the click on Set, or else while level.ts ran, and whether it ends before the new one. */
const OLD_READS: [isBeforeClick: boolean, isOldFirst: boolean][] = [[true, true], [true, false], [false, true], [false, false]];
for (const [isBeforeClick, isOldFirst] of OLD_READS) {
  test(`the Autoscaler tile never shows what a read gives that began ${isBeforeClick ? "before the click on Set" : "while level.ts ran"}, when it ends ${isOldFirst ? "before" : "after"} the one that Set started`, async () => {
    const it = await setting(holding(MODERATE));
    const tick = () => it.timers[0]!.tick(context());
    it.click("level-low");
    if (isBeforeClick) tick();
    it.click("set");
    if (!isBeforeClick) tick();
    if (isBeforeClick) await it.endLast(DONE);
    else await it.answer(DONE);
    assert.equal(world.reads.length, 2, "the new one doesn't wait for the old one");
    if (isOldFirst) {
      await it.answer(holding({ level: "aggressive", until: null }));
      assert.equal(it.texts("level"), "Moderate");
      tick();
      assert.equal(world.reads.length, 1, "the new one still goes on");
    }
    await it.endLast(holding(LOW));
    if (!isOldFirst) await it.answer(holding({ level: "aggressive", until: null }));
    assert.equal(it.texts("level"), "Low");
    tick();
    assert.equal(world.reads.length, 1, "it goes on reading");
  });
}

test("a Set of the Autoscaler tile that ends while Overview shows reads nothing until Compute comes on again", async () => {
  const it = await setting(holding(MODERATE));
  it.click("level-low");
  it.click("set");
  world.layout = v3("overview");
  await it.endLast(DONE);
  assert.equal(world.reads.length, 0);
  world.layout = v3("compute");
  it.see();
  await it.endLast(holding(LOW));
  assert.equal(it.texts("level"), "Low");
});

const OFF = { level: "off", until: null };
type Gap = "at once" | "once Compute shows again" | "once the window can be seen again";
/** Each row is the level that holds before a Set of Off, and when the read that follows begins. */
const GAPS: [holds: { level: string; until: string }, reads: Gap][] = [
  [LOW_FOR_NOW, "at once"],
  [MAX_FOR_NOW, "at once"],
  [LOW_FOR_NOW, "once Compute shows again"],
  [LOW_FOR_NOW, "once the window can be seen again"],
];
for (const [holds, reads] of GAPS) {
  test(`after a Set that worked, Set of the Autoscaler tile never acts on the old level, ${holds.level}, until it is read anew, which begins ${reads}`, async () => {
    const it = await setting(holding(holds));
    it.click("level-off");
    const { ids: before } = it.see(); // As Set was drawn while it took a click.
    it.click("set");
    if (reads === "once Compute shows again") world.layout = v3("overview");
    if (reads === "once the window can be seen again") world.visible = false;
    await it.endLast(DONE);
    assert.equal(world.reads.length, reads === "at once" ? 1 : 0);
    world.layout = v3("compute");
    world.visible = true;
    const isDimmed = () => {
      assert.deepEqual([it.texts("set"), it.has(it.el("set"), "alpha"), it.clickable().includes("set"), it.texts("needs-time")], ["Set", 0.45, false, null]);
      it.run(before.get("autoscaler-set"));
      assert.equal(it.sets().length, 1);
    };
    isDimmed();
    it.click("time-30m");
    isDimmed();
    if (reads === "once the window can be seen again") it.timers[0]!.tick(context());
    await it.endLast(holding(OFF));
    assert.deepEqual(it.marked(), ["level-off", "time-30m"], "a time that was picked meanwhile stays");
    it.click("set");
    assert.deepEqual(it.sets().at(-1), ["node", ["/home/herdr/mods/hive/level.ts", "off", "30m"]]);
  });
}

test("Set of the Autoscaler tile is lit again, and drawn so, once a read has followed a Set, also when that gives what the last one gave", async () => {
  const it = await setting(holding(LOW_FOR_NOW));
  const set = it.click("set");
  await it.endLast(DONE);
  assert.deepEqual([set.later.notified, it.clickable().includes("set")], [1, false]);
  await it.endLast(holding(LOW_FOR_NOW));
  assert.deepEqual([set.later.notified, it.clickable().includes("set")], [2, true]);
});

test("the square before Setting… in the Autoscaler tile blinks while level.ts runs and the tile can be seen, and nothing is drawn again for it else", async () => {
  const it = await setting(holding(LOW_FOR_NOW));
  /** Whether the timer has the tile drawn again, and how strong the square is then, or null for none. */
  const blink = () => {
    const cx = context();
    it.timers[1]!.tick(cx);
    const [square] = it.el("set").kids[0].kids;
    return [cx.notified, typeof square === "string" ? null : square.alpha];
  };
  assert.deepEqual(blink(), [0, null]);
  it.click("set");
  assert.deepEqual([blink(), blink(), blink()], [[1, 0.25], [1, 1], [1, 0.25]]);
  world.visible = false;
  assert.equal(blink()[0], 0, "the window is hidden");
  world.visible = true;
  world.layout = v3("overview");
  assert.equal(blink()[0], 0, "another view shows");
  world.layout = v3("compute");
  await it.endLast(DONE);
  assert.deepEqual(blink(), [0, null]);
});

/** Each row is a level that needs a time by what autoscaler.ts says, and the words beside Set. */
for (const [level, words] of [["max", "Max needs a time."], ["low", "Low needs a time."]] as const) {
  test(`Set of the Autoscaler tile is dimmed beside ${words} until a time is picked, when autoscaler.ts says so of ${level}`, async () => {
    const it = await setting(says({ levels: ROWS.map((row) => ({ ...row, needsTime: row.level === level })), level: MODERATE, dispatcher: running(0.5) }));
    const now = () => [it.texts("needs-time"), it.clickable().includes("set")];
    assert.deepEqual(now(), [null, false]);
    it.click("level-aggressive");
    assert.deepEqual(now(), [null, true]);
    const { ids: before } = it.see(); // As Set was drawn while it took a click.
    it.click(`level-${level}`);
    assert.deepEqual(now(), [words, false]);
    it.run(before.get("autoscaler-set"));
    assert.deepEqual(it.sets(), [], "nor does a click that comes before Set is drawn anew");
    it.click("time-2h");
    assert.deepEqual(now(), [null, true]);
    it.click("time-now");
    assert.deepEqual(now(), [words, false]);
  });
}

const REFUSED = "The level can't be saved to /Users/you/.hive/dispatcher/rent-level: EACCES: permission denied";
/** Each row is how level.ts ended, and why the tile then says that nothing was set. */
const FAILED: [what: string, ended: () => object, why: string][] = [
  ["says why", () => ({ code: 1, stdout: "", stderr: `${REFUSED}\n` }), REFUSED],
  ["is killed", () => ({ code: 137, stdout: "", stderr: "" }), "node ended with 137"],
  ["can't be started", () => Promise.reject(new Error("No such program: node")), "No such program: node"],
];
for (const [what, ended, why] of FAILED) {
  test(`the Autoscaler tile says in red under the row of Set why nothing was set, until the next pick or Set, and keeps the picks, when level.ts ${what}`, async () => {
    const it = await setting(holding(MODERATE));
    it.click("level-low");
    it.click("time-30m");
    const fails = async () => {
      const set = it.click("set");
      assert.equal(it.why(), null, "a new Set takes the last reason away");
      await it.endLast(ended());
      assert.equal(set.later.notified, 1, "it is drawn again, or it would stay at Setting…");
      assert.deepEqual([it.why(), it.marked()], [[why, "ansi1"], ["level-low", "time-30m"]]);
    };
    await fails();
    await it.endLast(holding(MODERATE));
    assert.deepEqual([it.why(), it.marked()], [[why, "ansi1"], ["level-low", "time-30m"]], "the read that follows leaves them there");
    const under = it.el("body").kids.map((kid: any) => kid.elementId);
    assert.equal(under.indexOf("autoscaler-why"), under.indexOf("autoscaler-holds") + 1);
    await fails();
    it.click("time-1h");
    assert.deepEqual([it.why(), it.marked()], [null, ["level-low", "time-1h"]]);
    it.click("set");
    assert.deepEqual(it.sets().map(([, [, ...args]]: [string, string[]]) => args.join(" ")), ["low 30m", "low 30m", "low 1h"]);
  });
}

/** Each row is whether a Set was refused before autoscaler.ts fails, or else a level and a time were only picked. */
for (const isRefused of [false, true]) {
  test(`the Autoscaler tile has only why autoscaler.ts failed and sets nothing then, and at the next read that works has ${isRefused ? "why the last Set was refused and the picks" : "the picks"} again`, async () => {
    const it = await setting(holding(MODERATE));
    it.click("level-low");
    it.click("time-30m");
    const { ids: before } = it.see(); // As Set was drawn while it took a click.
    if (isRefused) {
      it.click("set");
      await it.endLast({ code: 1, stdout: "", stderr: `${REFUSED}\n` });
    } else it.timers[0]!.tick(context());
    await it.endLast({ code: 1, stdout: "", stderr: "Error: it broke\n" });
    assert.deepEqual(it.see().texts.map(({ text }) => text), ["Autoscaler", "it broke"]);
    const count = it.sets().length;
    it.run(before.get("autoscaler-set"));
    assert.equal(it.sets().length, count, "a click that comes before the tile is drawn anew");
    it.timers[0]!.tick(context());
    await it.endLast(holding(MODERATE));
    assert.deepEqual([it.why(), it.marked(), it.clickable().includes("set")], [isRefused ? [REFUSED, "ansi1"] : null, ["level-low", "time-30m"], true]);
  });
}
