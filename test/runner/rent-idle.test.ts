// Starts hive: rent idle
// What hive rent idle says, how it ends, and what it saves. rent-level.test.ts,
// rent-level-gives-back.test.ts and rent-level-spare.test.ts have how the
// dispatcher goes by the idle time.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { USAGE } from "../../src/cli/usage.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { CLI, LIMIT, ownHome, test } from "../dispatching.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";

const after = (minutes: string) => `A rented machine is given back after ${minutes} with no run, at the levels low, moderate and aggressive. A spare stays while a run waits or a rented machine has one, and for that long after.\n`;
const NO_DISPATCHER = "No dispatcher is running, so this counts once one runs.\n";
const REFUSED = "hive rent idle takes a whole number of minutes from 1 to 60 with m, as in 5m.\n";
const NO_IDLE = "~/.hive/dispatcher/rent-idle has no idle time that hive knows. Set one with hive rent idle <time>, as in hive rent idle 1m.\n";

/** Each row is the file of the idle time, or null for none, or "a folder" in its place, whether a dispatcher runs, or 500 for one that can't answer, or "older" for one of an older hive, what is given after idle, how the command ends, what it says, on stdout when it ends with 0 and else on stderr, and the file then. The test's home folder is ~ in what it says. */
const SAYS: [what: string, file: string | null, dispatcher: boolean | 500 | "older", given: string[], status: number, says: string, then: string | null][] = [
  ["5m sets 5 minutes", null, true, ["5m"], 0, after("5 minutes"), "5\n"],
  ["1m sets 1 minute, with no dispatcher", "5\n", false, ["1m"], 0, after("1 minute") + NO_DISPATCHER, "1\n"],
  ["5m sets 5 minutes with a dispatcher that can't answer, and says so", "1\n", 500, ["5m"], 0, `${after("5 minutes")}The dispatcher didn't say how its machines stand. It answered with 500.\n`, "5\n"],
  ["5m sets 5 minutes with a dispatcher of an older hive, and says so", "1\n", "older", ["5m"], 0, `${after("5 minutes")}The dispatcher is of an older hive, so it doesn't go by the level. Stop it, then start it again.\n`, "5\n"],
  ["60m sets the longest time", null, true, ["60m"], 0, after("60 minutes"), "60\n"],
  ["5m replaces a file that can't be understood", "soon\n", true, ["5m"], 0, after("5 minutes"), "5\n"],
  ["alone says the time that is set, and nothing of the dispatcher", "5\n", false, [], 0, after("5 minutes"), "5\n"],
  ["alone says 1 minute when none was set", null, false, [], 0, after("1 minute"), null],
  ...["0m", "61m", "5", "2h", "1.5m", "05m", "-5m", ""].map((time): (typeof SAYS)[number] => [`refuses ${JSON.stringify(time)}`, "7\n", true, [time], 1, REFUSED, "7\n"]),
  ["alone says so when the file can't be understood", "61\n", true, [], 1, NO_IDLE, "61\n"],
  ["alone says so when the file can't be read", "a folder", true, [], 1, "The idle time can't be read from ~/.hive/dispatcher/rent-idle: EISDIR: illegal operation on a directory, read\n", "a folder"],
  ["5m says so when it can't be saved", "a folder", true, ["5m"], 1, "The idle time can't be saved to ~/.hive/dispatcher/rent-idle: EISDIR: illegal operation on a directory, rename '~/.hive/dispatcher/rent-idle.new' -> '~/.hive/dispatcher/rent-idle'\n", "a folder"],
  ["5m now prints the usage", "7\n", true, ["5m", "now"], 2, `${USAGE}\n`, "7\n"],
];

for (const [what, file, dispatcher, given, status, says, then] of SAYS) {
  test(`hive rent idle ${what}`, async (t) => {
    if (dispatcher === false) ownHome(t, "exit 0");
    else await fakeDispatcher(t, (to) => to.writeHead(dispatcher === 500 ? 500 : 200).end(JSON.stringify({ workers: [], waiting: [], ...(dispatcher === "older" ? {} : { renting: { rented: 0, why: null } }) })));
    const at = dispatcherFile("rent-idle");
    mkdirSync(path.dirname(at), { recursive: true });
    if (file === "a folder") mkdirSync(at);
    else if (file !== null) writeFileSync(at, file);
    const ended = await new Promise((resolve) => {
      execFile(process.execPath, [CLI, "rent", "idle", ...given], { timeout: LIMIT, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
        const [out, err] = [stdout, stderr].map((text) => text.replaceAll(process.env.HOME!, "~"));
        resolve({ status: error === null ? 0 : error.code, stdout: out, stderr: err });
      });
    });
    assert.deepEqual(ended, status === 0 ? { status, stdout: says, stderr: "" } : { status, stdout: "", stderr: says });
    if (then !== "a folder") assert.equal(existsSync(at) ? readFileSync(at, "utf8") : null, then);
  });
}
