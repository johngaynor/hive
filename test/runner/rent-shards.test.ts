// Starts hive: rent shards
// What hive rent shards says, how it ends, what it saves, and which number holds when,
// and from how long a run. rent-shards-rents.test.ts has how the runs go by it.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { USAGE } from "../../src/cli/usage.ts";
import { momentOf } from "../../src/runner/prices.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { setRentShards } from "../../src/runner/rent-shards-text.ts";
import { readRentShards } from "../../src/runner/rent-shards.ts";
import { CLI, LIMIT, ownHome, test } from "../dispatching.ts";
import { setEnv } from "../fake-claude.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";
import { MINUTE } from "./dispatcher-shared.ts";

/** Runs hive rent shards with those arguments, and gives back how it ends, with ~ for the test's home folder. Its local time is that of Kolkata. */
function rentShards(t: TestContext, args: string[]): Promise<{ status: unknown; stdout: string; stderr: string }> {
  setEnv(t, "TZ", "Asia/Kolkata");
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, "rent", "shards", ...args], { timeout: LIMIT, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
      const [out, err] = [stdout, stderr].map((text) => text.replaceAll(process.env.HOME!, "~"));
      resolve({ status: error === null ? 0 : error.code, stdout: out!, stderr: err! });
    });
  });
}

const on = (n: number, over = "5 minutes") => `A run of all the tests goes as ${n} shards when it took longer than ${over} before or hive has counted no run of it that passed, and the dispatcher rents for them by the level, as for any other run.\n`;
const AUTO = "hive rent shards is auto, so a run goes as shards by how long its tests took and how many machines could take it.\n";
const OFF = "hive rent shards is off, so no run is split into shards.\n";
const LEVEL_OFF = "The level is off, so nothing is rented and the tests go as if this were auto, until you set another with hive rent level.\n";
const NO_DISPATCHER = "No dispatcher is running, so this counts once one runs.\n";
const NO_SIGN_IN = { cantRent: "hive can't reach AWS with this computer's sign-in: Unable to locate credentials." };
const CANT_RENT = `The dispatcher can't rent now, so the tests go as if this were auto until it can:\n${NO_SIGN_IN.cantRent}\n`;
const OLDER = "The dispatcher is of an older hive, so it rents for no shard by itself, and the tests go as if this were auto. Stop it, then start it again.\n";
const REFUSED = "hive rent shards takes a whole number from 2 to 32, auto or off, as in hive rent shards 8.\n";
const REFUSED_OVER = "hive rent shards --over takes a whole number of minutes from 1 to 60 with m, as in 10m.\n";
const FILE = "~/.hive/dispatcher/rent-shards";
const UNKNOWN = `${FILE} can't be understood, since it isn't as hive rent shards saves it. Set it again with hive rent shards auto, off or a number.\n`;
const UNREAD = `What hive rent shards is set to can't be read from ${FILE}: EISDIR: illegal operation on a directory, read\n`;
const AT_1602 = "2099-12-22T10:32:00.000Z"; // By the clock of Kolkata.
const OVER_BY_NOW = "2020-12-22T10:32:00.000Z";
/** What hive says of a number that holds until that moment, from what it says of one with no end. `over` is from how long a run is split after that, where hive says so, and then it also names the runs that are split whatever that time is. */
const until = (moment: string, said: string, next: string, over?: string) => said.replace("\n", ` This holds until ${moment}, and then it is ${next} again${over === undefined ? "" : `, for runs that took longer than ${over} or that hive has counted no passing run of`}.\n`);

/** Each row is the file of the setting, or null for none, or "a folder" in its place, the file of the level, as the first, whether a dispatcher runs, or 500 for one that can't answer, or 404 for one of a hive so old that it can't say how its machines stand, or "older" for one of an older hive that doesn't say how it rents, or "before" for one of a hive that doesn't say whether it can rent, or "set shards" for one of a hive that rents by itself only for shards that hive test marked as those of hive rent shards, or why it can't, what is given after shards, how the command ends, what it says, on stdout when it ends with 0 and else on stderr, and the file of the setting then. The test's home folder is ~ in what it says. */
const SAYS: [what: string, file: string | null, level: string | null, dispatcher: boolean | 500 | 404 | "older" | "before" | "set shards" | typeof NO_SIGN_IN, given: string[], status: number, says: string, then: string | null][] = [
  ...[8, 2, 32].map((n): (typeof SAYS)[number] => [`${n} saves the number`, null, "low\n", true, [String(n)], 0, on(n), `${n}\n`]),
  ["8 takes the place of another number", "4\n", "low\n", true, ["8"], 0, on(8), "8\n"],
  ["off turns it off", "8\n", "low\n", true, ["off"], 0, OFF, "off\n"],
  ["off says nothing of the level off", "8\n", "off\n", true, ["off"], 0, OFF, "off\n"],
  ["auto takes the place of a number", "8\n", "low\n", true, ["auto"], 0, AUTO, "auto\n"],
  ["alone says that it is auto when it was never set", null, "low\n", true, [], 0, AUTO, null],
  ["alone says that it is auto", "auto\n", "low\n", true, [], 0, AUTO, "auto\n"],
  ["alone says that it is off", "off\n", "low\n", true, [], 0, OFF, "off\n"],
  ["alone says the number", "8\n", "low\n", true, [], 0, on(8), "8\n"],
  ["8 saves the number at the level off, and says that nothing is rented", null, "off\n", true, ["8"], 0, on(8) + LEVEL_OFF, "8\n"],
  ["8 saves the number with no level set, and says that nothing is rented", null, null, true, ["8"], 0, on(8) + LEVEL_OFF, "8\n"],
  ["alone says that nothing is rented at the level off", "8\n", "off\n", true, [], 0, on(8) + LEVEL_OFF, "8\n"],
  ["8 saves the number when the level can't be understood, and says why", null, "fast\n", true, ["8"], 0, `${on(8)}~/.hive/dispatcher/rent-level has no level that hive knows. The levels are low, moderate, aggressive, max and off. Set one with hive rent level <level>.\n`, "8\n"],
  ["alone says the number when the level can't be read, and why", "8\n", "a folder", true, [], 0, `${on(8)}The level at which the dispatcher rents can't be read from ~/.hive/dispatcher/rent-level: EISDIR: illegal operation on a directory, read\n`, "8\n"],
  ["8 saves the number with no dispatcher, and says so", null, "low\n", false, ["8"], 0, on(8) + NO_DISPATCHER, "8\n"],
  ["8 says both that the level is off and that no dispatcher runs", null, "off\n", false, ["8"], 0, on(8) + LEVEL_OFF + NO_DISPATCHER, "8\n"],
  ["8 saves the number on a computer on which no dispatcher ever ran, where its folder isn't there yet", null, null, false, ["8"], 0, on(8) + LEVEL_OFF + NO_DISPATCHER, "8\n"],
  ["off says that no dispatcher runs", "8\n", "low\n", false, ["off"], 0, OFF + NO_DISPATCHER, "off\n"],
  ["8 saves the number with a dispatcher that can't answer, and says so", null, "low\n", 500, ["8"], 0, `${on(8)}The dispatcher didn't say how its machines stand. It answered with 500.\n`, "8\n"],
  ...([
    ["a hive that rents for no shard by itself", "before"],
    ["a hive that rents by itself only for shards with a mark that hive test no longer gives them", "set shards"],
    ["an older hive that doesn't go by the level", "older"],
    ["a hive so old that it can't say how its machines stand", 404],
  ] as const).map(([hive, dispatcher]): (typeof SAYS)[number] => [`8 saves the number with a dispatcher of ${hive}, and says that it rents for no shard by itself`, null, "low\n", dispatcher, ["8"], 0, on(8) + OLDER, "8\n"]),
  ["8 says at the level off also that the dispatcher is of an older hive, since another level doesn't have it rent for the shards", null, "off\n", "before", ["8"], 0, on(8) + LEVEL_OFF + OLDER, "8\n"],
  ["off says that the dispatcher is of an older hive that doesn't go by the level", "8\n", "low\n", "older", ["off"], 0, `${OFF}The dispatcher is of an older hive, so it doesn't go by the level. Stop it, then start it again.\n`, "off\n"],
  ["8 saves the number while the dispatcher can't rent, and says why", null, "low\n", NO_SIGN_IN, ["8"], 0, on(8) + CANT_RENT, "8\n"],
  ["alone says that the dispatcher can't rent, and why", "8\n", "low\n", NO_SIGN_IN, [], 0, on(8) + CANT_RENT, "8\n"],
  ["8 says at the level off only that, also while the dispatcher can't rent", null, "off\n", NO_SIGN_IN, ["8"], 0, on(8) + LEVEL_OFF, "8\n"],
  ["off says nothing of a dispatcher that can't rent", "8\n", "low\n", NO_SIGN_IN, ["off"], 0, OFF, "off\n"],
  ...["1", "33", "08", "2.5", "-8", "eight", "OFF", "AUTO", ""].map((word): (typeof SAYS)[number] => [`refuses ${JSON.stringify(word)}`, "4\n", "low\n", true, [word], 1, REFUSED, "4\n"]),
  ...["soon\n", "1\n", "33\n", "08\n", ""].map((file): (typeof SAYS)[number] => [`alone says so when the file has ${JSON.stringify(file)}`, file, "low\n", true, [], 1, UNKNOWN, file]),
  ["alone says so when the file can't be read", "a folder", "low\n", true, [], 1, UNREAD, "a folder"],
  ["8 takes the place of a file that can't be understood", "soon\n", "low\n", true, ["8"], 0, on(8), "8\n"],
  ...([
    ["10m", "10 minutes", "8 over 10m\n"],
    ["1m", "1 minute", "8 over 1m\n"],
    ["60m", "60 minutes", "8 over 60m\n"],
    ["5m", "5 minutes", "8\n"], // As with no --over.
  ] as const).map(([time, over, then]): (typeof SAYS)[number] => [`8 --over ${time} saves the number and from how long a run is split`, "4 over 20m\n", "low\n", true, ["8", "--over", time], 0, on(8, over), then]),
  ["8 is for runs of more than 5 minutes again, whatever time was set before", "4 over 10m\n", "low\n", true, ["8"], 0, on(8), "8\n"],
  ["alone says the number and from how long a run is split", "8 over 10m\n", "low\n", true, [], 0, on(8, "10 minutes"), "8 over 10m\n"],
  ...["0m", "61m", "1h", "60", "2.5m", "-5m", "08m", "ten", "10M"].map((time): (typeof SAYS)[number] => [`refuses to split a run from ${time} on`, "4\n", "low\n", true, ["8", "--over", time], 1, REFUSED_OVER, "4\n"]),
  ["refuses from how long a run is split before the time that this is for, also when that comes first", "4\n", "low\n", true, ["16", "--for", "0m", "--over", "0m"], 1, REFUSED_OVER, "4\n"],
  ["refuses a number that isn't allowed before from how long a run is split", "4\n", "low\n", true, ["33", "--over", "0m", "--for", "0m"], 1, REFUSED, "4\n"],
  ...(([
    ["8", "", "8\n", "8"],
    ["off", "", "off\n", "off"],
    ["auto", "", "auto\n", "auto"],
    ["another number for a while", "", "4 until 2099-12-23T10:32:00.000Z\n8\n", "4"],
    ["8 for longer runs", "", "8 over 10m\n", "8", "10 minutes"],
    ["another number for a while and for shorter runs", " over 10m", "4 over 1m until 2099-12-23T10:32:00.000Z\n8\n", "4", "1 minute"],
    ["8 for the runs that no time was set for", " over 10m", "8\n", "8", "5 minutes"],
    ["8 for the same runs, of which it says nothing", " over 10m", "8 over 10m\n", "8"],
    ["off, for which there is no time", " over 10m", "off\n", "off"],
  ] as [what: string, over: string, before: string, next: string, nextOver?: string][]).map(([what, over, before, next, nextOver]): (typeof SAYS)[number] => {
    const file = `16${over} until ${AT_1602}\n${before}`;
    return [`alone says until when a number for a while holds${over === "" ? "" : " with a time of its own"}, and that it is ${what} again then`, file, "low\n", true, [], 0, until("22 Dec 16:02", on(16, over === "" ? undefined : "10 minutes"), next, nextOver), file];
  })),
  ["alone says until when a number for a while holds before it says that nothing is rented at the level off", `16 until ${AT_1602}\n8\n`, "off\n", true, [], 0, until("22 Dec 16:02", on(16), "8") + LEVEL_OFF, `16 until ${AT_1602}\n8\n`],
  ["alone says no time once that of a number for a while is over", `16 until ${OVER_BY_NOW}\n8\n`, "low\n", true, [], 0, on(8), `16 until ${OVER_BY_NOW}\n8\n`],
  ["4 takes the place of a number for a while and of the one before it", `16 until ${AT_1602}\n8\n`, "low\n", true, ["4"], 0, on(4), "4\n"],
  ["off takes the place of a number for a while and of the one before it", `16 until ${AT_1602}\n8\n`, "low\n", true, ["off"], 0, OFF, "off\n"],
  ...[`16 until ${AT_1602}\n`, "16\n8\n", "16 until soon\n8\n", "16 until 2099-12-22\n8\n", `16 ${AT_1602}\n8\n`, `16 until ${AT_1602} more\n8\n`, `33 until ${AT_1602}\n8\n`, `off until ${AT_1602}\n8\n`, `auto until ${AT_1602}\n8\n`, "auto over 10m\n", "8 over\n", "8 over 0m\n", "8 over 61m\n", "8 over 10\n", "8 10m\n", "8 under 10m\n", "33 over 10m\n", "8 over 10m more\n", "off over 10m\n", `16 before ${AT_1602}\n8\n`, `16 over until ${AT_1602}\n8\n`, `16 until ${AT_1602} over 10m\n8\n`, `until ${AT_1602}\n8\n`].map((file): (typeof SAYS)[number] => [`alone says so when the file has ${JSON.stringify(file)}`, file, "low\n", true, [], 1, UNKNOWN, file]),
  ...["0m", "-1h", "1.5h", "30", "2d", "h", "02h", `${"9".repeat(20)}h`].map((time): (typeof SAYS)[number] => [`refuses the time ${time}`, "4\n", "low\n", true, ["16", "--for", time], 1, `hive rent shards can't be set for ${time}. Give a whole number from 1 up with m or h, as in 30m or 2h.\n`, "4\n"]),
  ["refuses a number that isn't allowed before its time", "4\n", "low\n", true, ["33", "--for", "0m"], 1, REFUSED, "4\n"],
  ["sets no number for a while when the file can't be read, since what holds after it isn't known", "a folder", "low\n", true, ["16", "--for", "2h"], 1, UNREAD, "a folder"],
  ["sets no number for a while when the file can't be understood, since what holds after it isn't known", "soon\n", "low\n", true, ["16", "--for", "2h"], 1, UNKNOWN, "soon\n"],
  ["8 says so when it can't be saved", "a folder", "low\n", true, ["8"], 1, `What hive rent shards is to be set to can't be saved to ${FILE}: EISDIR: illegal operation on a directory, rename '${FILE}.new' -> '${FILE}'\n`, "a folder"],
  ...[["--for"], ["16", "--for"], ["16", "--for", ""], ["", "--for", "2h"], ["--for", "2h"], ["--for", "2h", "16"], ["16", "2h"], ["16", "for", "2h"], ["16", "--for", "2h", "more"], ["16", "--for", "2h", "--for", "1h"], ["off", "--for", "2h"], ["8", "--over"], ["8", "--over", ""], ["--over"], ["--over", "10m"], ["8", "over", "10m"], ["8", "--over", "10m", "--over", "5m"], ["8", "--over", "10m", "--for"], ["off", "--over", "10m"], ["off", "--over", "10m", "--for", "2h"], ["auto", "--for", "2h"], ["auto", "--over", "10m"]].map((given): (typeof SAYS)[number] => [`${given.map((arg) => arg || '""').join(" ")} prints the usage`, "4\n", "low\n", true, given, 2, `${USAGE}\n`, "4\n"]),
];

for (const [what, file, level, dispatcher, given, status, says, then] of SAYS) {
  test(`hive rent shards ${what}`, async (t) => {
    if (dispatcher === false) ownHome(t, "exit 0");
    else await fakeDispatcher(t, (to) => to.writeHead(typeof dispatcher === "number" ? dispatcher : 200).end(JSON.stringify({ workers: [], waiting: [], ...(dispatcher === "older" ? {} : { renting: { rented: 0, why: null } }), ...(dispatcher === true || dispatcher === "set shards" ? { cantRent: null } : {}), ...(typeof dispatcher === "object" ? dispatcher : {}), ...(dispatcher === true || typeof dispatcher === "object" ? { rentsEachShard: true } : {}) })));
    const setting = dispatcherFile("rent-shards");
    for (const [at, has] of [[setting, file], [dispatcherFile("rent-level"), level]] as const) {
      if (has === null) continue; // With neither file, the dispatcher's folder isn't there, unless one runs.
      mkdirSync(path.dirname(at), { recursive: true });
      if (has === "a folder") mkdirSync(at);
      else writeFileSync(at, has);
    }
    assert.deepEqual(await rentShards(t, given), status === 0 ? { status, stdout: says, stderr: "" } : { status, stdout: "", stderr: says });
    assert.deepEqual(!existsSync(setting) ? null : statSync(setting).isDirectory() ? "a folder" : readFileSync(setting, "utf8"), then);
  });
}

/** Each row is what is given after shards, what the file then has before `until`, from how long it says that a run is split, and from how long after the 2 hours, where it says so. The file has 8 before. */
const FOR_2H: [given: string[], line: string, over: string, next?: string][] = [
  [["16", "--for", "2h"], "16", "5 minutes"],
  [["16", "--over", "10m", "--for", "2h"], "16 over 10m", "10 minutes", "5 minutes"],
  [["16", "--for", "2h", "--over", "10m"], "16 over 10m", "10 minutes", "5 minutes"],
];

for (const [given, line, over, next] of FOR_2H) {
  test(`hive rent shards ${given.join(" ")} sets 16 until then, and says from how long a run is split, until when, and that it is 8 again then`, async (t) => {
    ownHome(t, "exit 0");
    const file = dispatcherFile("rent-shards");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(dispatcherFile("rent-level"), "low\n");
    writeFileSync(file, "8\n");
    const before = Date.now();
    const ended = await rentShards(t, given);
    const after = Date.now();
    const text = readFileSync(file, "utf8");
    const [, has, moment] = /^(.+) until (\S+)\n8\n$/.exec(text) ?? assert.fail(text);
    assert.equal(has, line);
    const ends = Date.parse(moment!);
    assert.ok(ends >= before + 120 * MINUTE && ends <= after + 120 * MINUTE, text);
    assert.deepEqual(ended, { status: 0, stdout: until(momentOf(ends), on(16, over), "8", next) + NO_DISPATCHER, stderr: "" });
  });
}

/** Each row is what is set, each with the minute at which it is, the time that it is set for, if any, and from how long a run is split, if given, and then which number holds at some minutes, or auto or off, and from how many minutes a run is split then, where that isn't 5. No dispatcher runs meanwhile. */
const IN_TURN: [what: string, sets: [minute: number, word: string, time?: string, over?: string][], holds: [minute: number, shards: number | "auto" | "off", over?: number][]][] = [
  ["a number for a while over none", [[0, "16", "30m"]], [[0, 16], [29.99, 16], [30, "auto"]]],
  ["a number for a while over off", [[0, "off"], [0, "16", "30m"]], [[0, 16], [29.99, 16], [30, "off"]]],
  ["a number for a while over one with no end", [[0, "8"], [0, "16", "2h"]], [[0, 16], [119.99, 16], [120, 8], [9_999, 8]]],
  ["a number for a shorter while over one for a longer while", [[0, "8"], [0, "16", "2h"], [10, "4", "30m"]], [[10, 4], [39.99, 4], [40, 16], [119.99, 16], [120, 8]]],
  ["a number for a longer while over one for a shorter while", [[0, "8"], [0, "16", "30m"], [10, "4", "2h"]], [[10, 4], [30, 4], [129.99, 4], [130, 8]]],
  ["a number without a time over one for a while", [[0, "8"], [0, "16", "2h"], [10, "4"]], [[10, 4], [119.99, 4], [120, 4], [9_999, 4]]],
  ["off over a number for a while", [[0, "8"], [0, "16", "2h"], [10, "off"]], [[10, "off"], [119.99, "off"], [120, "off"], [9_999, "off"]]],
  ["a number for a while and for shorter runs over one for longer runs", [[0, "8", undefined, "10m"], [0, "16", "2h", "2m"]], [[0, 16, 2], [119.99, 16, 2], [120, 8, 10], [9_999, 8, 10]]],
];

for (const [what, sets, holds] of IN_TURN) {
  test(`with hive rent shards, ${what} holds ${sets.at(-1)![2] === undefined ? "from then on" : "for its time, and then the one before does"}`, async (t) => {
    ownHome(t, "exit 0");
    const start = Date.now();
    t.mock.timers.enable({ apis: ["Date"], now: start });
    for (const [minute, word, time, over] of sets) {
      t.mock.timers.setTime(start + minute * MINUTE);
      await setRentShards(word, time, over);
    }
    const held = holds.map(([minute]) => {
      t.mock.timers.setTime(start + minute * MINUTE);
      const set = readRentShards();
      if (typeof set === "string") return [minute, set];
      return set.over === 5 * 60 ? [minute, set.shards] : [minute, set.shards, set.over / 60];
    });
    assert.deepEqual(held, holds);
  });
}

test("the usage has each form of hive rent shards, with what it does, and names its shards nowhere as ones that don't wait", async () => {
  assert.doesNotMatch(USAGE, /comes? of hive rent shards/);
  for (const form of [/\n  hive rent shards <n> {2,}\S.*(\n {30}.*)*counted no passing run of/, /\n  hive rent shards <n> --for <time>\n +\S.* what held before holds again\n/, /\n  hive rent shards <n> --over <time>\n +\S.*from 1m to 60m.*\n +\S.*counted no passing run of .* --for, in either order\n/, /\n  hive rent shards auto {7}\S.*by how long their tests took/, /\n  hive rent shards off {8}\S.*\bno run\b/,/\n  hive rent shards {12}\S.* until when/]) assert.match(USAGE, form);
});
