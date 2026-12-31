// Starts hive: rent idle
// What hive rent idle says, how it ends, and what it saves. rent-set.test.ts has the
// idle time of one level, and rent-level.test.ts, rent-level-idle.test.ts and
// rent-level-spare.test.ts have how the dispatcher goes by the idle time.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { USAGE } from "../../src/cli/usage.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { CLI, LIMIT, ownHome, test } from "../dispatching.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";

const after = (minutes: string) => `A rented machine is given back after ${minutes} with no run, at the levels low, moderate and aggressive. A spare stays while a run waits or a rented machine has one, and for that long after.\n`;
/** What it says when the levels have times that differ, from what it says of the machines. */
const differ = (machines: string) => `${machines} A spare stays while a run waits or a rented machine has one, and for its level's time after.\n`;
const NO_DISPATCHER = "No dispatcher is running, so this counts once one runs.\n";
const REFUSED = "hive rent idle takes a whole number of minutes from 1 to 60 with m, as in 5m.\n";
const NO_IDLE = "~/.hive/dispatcher/rent-idle has no idle time that hive knows. Set one with hive rent idle <time>, as in hive rent idle 1m.\n";
const FILE = "~/.hive/dispatcher/rent-figures.json";
const BAD_FIGURES = '{"low":{"idle":61}}';
const NO_FIGURES = `${FILE} can't be used, since it has 61 as idle at low, which takes a whole number of minutes from 1 to 60. Put it right, or remove it for hive's own figures.\n`;
const FIGURES_UNREAD = `The figures of the rent levels can't be read from ${FILE}: EISDIR: illegal operation on a directory, read\n`;

const NO_SHARDS = "~/.hive/dispatcher/rent-shards has no shards that hive knows. Put a whole number from 2 to 32, auto or off on its last line, or remove it for auto at each level where none is set.\n";
const SHARDS_UNREAD = "The shards can't be read from ~/.hive/dispatcher/rent-shards: EISDIR: illegal operation on a directory, read\n";

/** What rent-figures.json, rent-idle and, where it matters, rent-shards have, or null for one that isn't there, or "a folder" in its place. */
type Files = [figures: string | null, idle: string | null, shards?: string | null];

/** Both files once that many minutes are set with nothing else. */
const allAt = (minutes: number): Files => [`{"low":{"idle":${minutes}},"moderate":{"idle":${minutes}},"aggressive":{"idle":${minutes}}}\n`, null];

/** Each row is these files, whether a dispatcher runs, or 500 for one that can't answer, or "older" for one of an older hive, what is given after idle, how the command ends, what it says, on stdout when it ends with 0 and else on stderr, and the files then. The test's home folder is ~ in what it says. */
const SAYS: [what: string, files: Files, dispatcher: boolean | 500 | "older", given: string[], status: number, says: string, then: Files][] = [
  ["5m sets 5 minutes at the three levels", [null, null], true, ["5m"], 0, after("5 minutes"), allAt(5)],
  ["1m sets 1 minute, with no dispatcher", allAt(5), false, ["1m"], 0, after("1 minute") + NO_DISPATCHER, allAt(1)],
  ["5m sets 5 minutes with a dispatcher that can't answer, and says so", allAt(1), 500, ["5m"], 0, `${after("5 minutes")}The dispatcher didn't say how its machines stand. It answered with 500.\n`, allAt(5)],
  ["5m sets 5 minutes with a dispatcher of an older hive, and says so", allAt(1), "older", ["5m"], 0, `${after("5 minutes")}The dispatcher is of an older hive, so it doesn't go by the level. Stop it, then start it again.\n`, allAt(5)],
  ["60m sets the longest time", [null, null], true, ["60m"], 0, after("60 minutes"), allAt(60)],
  ["5m replaces times that differ, and keeps for how long a run waits", ['{"moderate":{"wait":7,"idle":3}}', null], true, ["5m"], 0, after("5 minutes"), ['{"moderate":{"wait":7,"idle":5},"low":{"idle":5},"aggressive":{"idle":5}}\n', null]],
  ["5m removes rent-idle", [null, "7\n"], true, ["5m"], 0, after("5 minutes"), allAt(5)],
  ["5m removes a rent-idle that can't be understood", [null, "soon\n"], true, ["5m"], 0, after("5 minutes"), allAt(5)],
  ["alone says the time that is set, and nothing of the dispatcher", allAt(5), false, [], 0, after("5 minutes"), allAt(5)],
  ["alone says the time that rent-idle has", [null, "5\n"], false, [], 0, after("5 minutes"), [null, "5\n"]],
  ["alone says 1 minute when none was set", [null, null], false, [], 0, after("1 minute"), [null, null]],
  ["alone says each level's time when only low has another", ['{"low":{"idle":5}}', null], true, [], 0, differ("A rented machine is given back after 5 minutes with no run at low, after 1 minute at moderate and after 1 minute at aggressive."), ['{"low":{"idle":5}}', null]],
  ["alone says each level's own time before that of rent-idle", ['{"moderate":{"idle":1}}', "5\n"], true, [], 0, differ("A rented machine is given back after 5 minutes with no run at low, after 1 minute at moderate and after 5 minutes at aggressive."), ['{"moderate":{"idle":1}}', "5\n"]],
  ["alone says the time that each level has of its own, whatever rent-idle has", [allAt(5)[0], "soon\n"], true, [], 0, after("5 minutes"), [allAt(5)[0], "soon\n"]],
  ...["0m", "61m", "5", "2h", "1.5m", "05m", "-5m", ""].map((time): (typeof SAYS)[number] => [`refuses ${JSON.stringify(time)}`, [null, "7\n"], true, [time], 1, REFUSED, [null, "7\n"]]),
  ["alone says so when rent-idle can't be understood", [null, "61\n"], true, [], 1, NO_IDLE, [null, "61\n"]],
  ["alone says so when rent-idle can't be understood and only low has a time of its own", ['{"low":{"idle":5}}', "61\n"], true, [], 1, NO_IDLE, ['{"low":{"idle":5}}', "61\n"]],
  ["alone says so when rent-idle can't be read", [null, "a folder"], true, [], 1, "The idle time can't be read from ~/.hive/dispatcher/rent-idle: EISDIR: illegal operation on a directory, read\n", [null, "a folder"]],
  ["5m says so when rent-idle can't be removed", [null, "a folder"], true, ["5m"], 1, `The figures were saved to ${FILE}, but ~/.hive/dispatcher/rent-idle can't be removed, and a level with no idle time of its own still goes by it: Path is a directory: rm returned EISDIR (is a directory) ~/.hive/dispatcher/rent-idle\n`, [allAt(5)[0], "a folder"]],
  ...([["alone", []], ["5m", ["5m"]]] as const).flatMap(([what, given]): typeof SAYS => [
    [`${what} is refused while rent-figures.json has a figure that isn't allowed`, [BAD_FIGURES, "7\n"], true, [...given], 1, NO_FIGURES, [BAD_FIGURES, "7\n"]],
    [`${what} is refused while rent-figures.json can't be read`, ["a folder", null], true, [...given], 1, FIGURES_UNREAD, ["a folder", null]],
  ]),
  ...[null, "soon\n"].map((idle): (typeof SAYS)[number] => [`5m takes what rent-shards has over for the five levels, and removes that file${idle === null ? "" : ", also with a rent-idle that can't be understood"}`, [null, idle, "8\n"], true, ["5m"], 0, after("5 minutes"), ['{"low":{"shards":8,"idle":5},"moderate":{"shards":8,"idle":5},"aggressive":{"shards":8,"idle":5},"max":{"shards":8},"off":{"shards":8}}\n', null, null]]),
  ["5m takes what rent-shards has over and removes it, also when rent-idle can't be removed", [null, "a folder", "8\n"], true, ["5m"], 1, `The figures were saved to ${FILE}, but ~/.hive/dispatcher/rent-idle can't be removed, and a level with no idle time of its own still goes by it: Path is a directory: rm returned EISDIR (is a directory) ~/.hive/dispatcher/rent-idle\n`, ['{"low":{"shards":8,"idle":5},"moderate":{"shards":8,"idle":5},"aggressive":{"shards":8,"idle":5},"max":{"shards":8},"off":{"shards":8}}\n', "a folder", null]],
  ["5m is refused while rent-shards can't be understood", [null, "7\n", "33\n"], true, ["5m"], 1, NO_SHARDS, [null, "7\n", "33\n"]],
  ["5m is refused while rent-shards can't be read", [null, null, "a folder"], true, ["5m"], 1, SHARDS_UNREAD, [null, null, "a folder"]],
  ["alone says nothing of a rent-shards that can't be understood", [null, "5\n", "33\n"], true, [], 0, after("5 minutes"), [null, "5\n", "33\n"]],
  ["5m now prints the usage",[null, "7\n"], true, ["5m", "now"], 2, `${USAGE}\n`, [null, "7\n"]],
];

for (const [what, files, dispatcher, given, status, says, then] of SAYS) {
  test(`hive rent idle ${what}`, async (t) => {
    if (dispatcher === false) ownHome(t, "exit 0");
    else await fakeDispatcher(t, (to) => to.writeHead(dispatcher === 500 ? 500 : 200).end(JSON.stringify({ workers: [], waiting: [], ...(dispatcher === "older" ? {} : { renting: { rented: 0, why: null } }) })));
    const at = [dispatcherFile("rent-figures.json"), dispatcherFile("rent-idle"), dispatcherFile("rent-shards")];
    mkdirSync(path.dirname(at[0]!), { recursive: true });
    for (const [i, file = null] of files.entries()) {
      if (file === "a folder") mkdirSync(at[i]!);
      else if (file !== null) writeFileSync(at[i]!, file);
    }
    const ended = await new Promise((resolve) => {
      execFile(process.execPath, [CLI, "rent", "idle", ...given], { timeout: LIMIT, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
        const [out, err] = [stdout, stderr].map((text) => text.replaceAll(process.env.HOME!, "~"));
        resolve({ status: error === null ? 0 : error.code, stdout: out, stderr: err });
      });
    });
    assert.deepEqual(ended, status === 0 ? { status, stdout: says, stderr: "" } : { status, stdout: "", stderr: says });
    assert.deepEqual(at.map((file) => (!existsSync(file) ? null : statSync(file).isDirectory() ? "a folder" : readFileSync(file, "utf8"))), [...then, null].slice(0, 3));
  });
}
