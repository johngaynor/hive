// Starts hive: rent shards
// What hive rent shards says, how it ends, and what it saves.
// rent-shards-rents.test.ts has how the runs go by it.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { USAGE } from "../../src/cli/usage.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { CLI, LIMIT, ownHome, test } from "../dispatching.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";

const on = (n: number) => `A run of all the tests goes as ${n} shards when it took longer than 5 minutes before or hive has counted no run of it that passed, and the dispatcher rents a machine for each shard that has none, up to the level's most.\n`;
const OFF = "hive rent shards is off, so a run goes as shards by how long its tests took and how many machines are free.\n";
const LEVEL_OFF = "The level is off, so nothing is rented and the tests go as if this were off, until you set another with hive rent level.\n";
const NO_DISPATCHER = "No dispatcher is running, so this counts once one runs.\n";
const NO_SIGN_IN = { cantRent: "hive can't reach AWS with this computer's sign-in: Unable to locate credentials." };
const CANT_RENT = `The dispatcher can't rent now, so the tests go as if this were off until it can:\n${NO_SIGN_IN.cantRent}\n`;
const OLDER = "The dispatcher is of an older hive, so it rents for no shard by itself, and the tests go as if this were off. Stop it, then start it again.\n";
const REFUSED = "hive rent shards takes a whole number from 2 to 32, or off, as in hive rent shards 8.\n";
const FILE = "~/.hive/dispatcher/rent-shards";
const UNKNOWN = `${FILE} has no number of shards that hive knows. Set one with hive rent shards 8, or turn it off with hive rent shards off.\n`;

/** Each row is the file of the setting, or null for none, or "a folder" in its place, the file of the level, as the first, whether a dispatcher runs, or 500 for one that can't answer, or 404 for one of a hive so old that it can't say how its machines stand, or "older" for one of an older hive that doesn't say how it rents, or "before" for one of a hive that doesn't say whether it can rent, or why it can't, what is given after shards, how the command ends, what it says, on stdout when it ends with 0 and else on stderr, and the file of the setting then. The test's home folder is ~ in what it says. */
const SAYS: [what: string, file: string | null, level: string | null, dispatcher: boolean | 500 | 404 | "older" | "before" | typeof NO_SIGN_IN, given: string[], status: number, says: string, then: string | null][] = [
  ...[8, 2, 32].map((n): (typeof SAYS)[number] => [`${n} saves the number`, null, "low\n", true, [String(n)], 0, on(n), `${n}\n`]),
  ["8 takes the place of another number", "4\n", "low\n", true, ["8"], 0, on(8), "8\n"],
  ["off turns it off", "8\n", "low\n", true, ["off"], 0, OFF, "off\n"],
  ["off says nothing of the level off", "8\n", "off\n", true, ["off"], 0, OFF, "off\n"],
  ["alone says that it is off when it was never set", null, "low\n", true, [], 0, OFF, null],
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
    ["an older hive that doesn't go by the level", "older"],
    ["a hive so old that it can't say how its machines stand", 404],
  ] as const).map(([hive, dispatcher]): (typeof SAYS)[number] => [`8 saves the number with a dispatcher of ${hive}, and says that it rents for no shard by itself`, null, "low\n", dispatcher, ["8"], 0, on(8) + OLDER, "8\n"]),
  ["8 says at the level off also that the dispatcher is of an older hive, since another level doesn't have it rent for the shards", null, "off\n", "before", ["8"], 0, on(8) + LEVEL_OFF + OLDER, "8\n"],
  ["off says that the dispatcher is of an older hive that doesn't go by the level", "8\n", "low\n", "older", ["off"], 0, `${OFF}The dispatcher is of an older hive, so it doesn't go by the level. Stop it, then start it again.\n`, "off\n"],
  ["8 saves the number while the dispatcher can't rent, and says why", null, "low\n", NO_SIGN_IN, ["8"], 0, on(8) + CANT_RENT, "8\n"],
  ["alone says that the dispatcher can't rent, and why", "8\n", "low\n", NO_SIGN_IN, [], 0, on(8) + CANT_RENT, "8\n"],
  ["8 says at the level off only that, also while the dispatcher can't rent", null, "off\n", NO_SIGN_IN, ["8"], 0, on(8) + LEVEL_OFF, "8\n"],
  ["off says nothing of a dispatcher that can't rent", "8\n", "low\n", NO_SIGN_IN, ["off"], 0, OFF, "off\n"],
  ...["1", "33", "08", "2.5", "-8", "eight", "OFF", ""].map((word): (typeof SAYS)[number] => [`refuses ${JSON.stringify(word)}`, "4\n", "low\n", true, [word], 1, REFUSED, "4\n"]),
  ...["soon\n", "1\n", "33\n", "08\n", ""].map((file): (typeof SAYS)[number] => [`alone says so when the file has ${JSON.stringify(file)}`, file, "low\n", true, [], 1, UNKNOWN, file]),
  ["alone says so when the file can't be read", "a folder", "low\n", true, [], 1, `What hive rent shards is set to can't be read from ${FILE}: EISDIR: illegal operation on a directory, read\n`, "a folder"],
  ["8 takes the place of a file that can't be understood", "soon\n", "low\n", true, ["8"], 0, on(8), "8\n"],
  ["8 says so when it can't be saved", "a folder", "low\n", true, ["8"], 1, `What hive rent shards is to be set to can't be saved to ${FILE}: EISDIR: illegal operation on a directory, rename '${FILE}.new' -> '${FILE}'\n`, "a folder"],
  ["8 --for 2h prints the usage", "4\n", "low\n", true, ["8", "--for", "2h"], 2, `${USAGE}\n`, "4\n"],
];

for (const [what, file, level, dispatcher, given, status, says, then] of SAYS) {
  test(`hive rent shards ${what}`, async (t) => {
    if (dispatcher === false) ownHome(t, "exit 0");
    else await fakeDispatcher(t, (to) => to.writeHead(typeof dispatcher === "number" ? dispatcher : 200).end(JSON.stringify({ workers: [], waiting: [], ...(dispatcher === "older" ? {} : { renting: { rented: 0, why: null } }), ...(dispatcher === true ? { cantRent: null } : typeof dispatcher === "object" ? dispatcher : {}) })));
    const setting = dispatcherFile("rent-shards");
    for (const [at, has] of [[setting, file], [dispatcherFile("rent-level"), level]] as const) {
      if (has === null) continue; // With neither file, the dispatcher's folder isn't there, unless one runs.
      mkdirSync(path.dirname(at), { recursive: true });
      if (has === "a folder") mkdirSync(at);
      else writeFileSync(at, has);
    }
    const ended = await new Promise((resolve) => {
      execFile(process.execPath, [CLI, "rent", "shards", ...given], { timeout: LIMIT, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
        const [out, err] = [stdout, stderr].map((text) => text.replaceAll(process.env.HOME!, "~"));
        resolve({ status: error === null ? 0 : error.code, stdout: out, stderr: err });
      });
    });
    assert.deepEqual(ended, status === 0 ? { status, stdout: says, stderr: "" } : { status, stdout: "", stderr: says });
    assert.deepEqual(!existsSync(setting) ? null : statSync(setting).isDirectory() ? "a folder" : readFileSync(setting, "utf8"), then);
  });
}

test("the usage has each form of hive rent shards, with what it does", async () => {
  for (const form of [/\n  hive rent shards <n> +\S.*(\n {30}.*)*counted no passing run of/, /\n  hive rent shards off +\S/, /\n  hive rent shards {2,}\S/]) assert.match(USAGE, form);
});
