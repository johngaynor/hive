// Starts hive: rent set
// What hive rent set says, how it ends, and what it saves. rent-level.test.ts,
// rent-level-rents.test.ts, rent-level-max.test.ts and rent-spike-rents.test.ts have
// how the dispatcher goes by a figure that is set.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { USAGE } from "../../src/cli/usage.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { CLI, LIMIT, ownHome, test } from "../dispatching.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";

/** What the command says of low once a run waits that long there, such as `has waited 3 minutes`, and so many machines are rented at most. */
const low = (waits: string, most = 5) => `At low, the dispatcher rents a machine for each run that ${waits}, ${most} at most, and gives each back after 1 minute with no run.${waits === "waits" ? "" : " A run that no busy machine could take doesn't wait."}\n`;
const MODERATE = "At moderate, the dispatcher rents a machine for each run that has waited 3 minutes, or at once when 5 or more runs wait, 8 at most, and gives each back after 1 minute with no run. A run that no busy machine could take doesn't wait.\n";
const AGGRESSIVE = "At aggressive, the dispatcher rents a machine for each run that has waited 3 minutes and 1 spare, 32 at most, and gives each back after 1 minute with no run. The spare stays while a run waits or a rented machine has one. A run that no busy machine could take doesn't wait.\n";
/** The same with so many machines at most, and with the time that a run waits by default. */
const aggressive = (most: number) => `At aggressive, the dispatcher rents a machine for each run that waits and 1 spare, ${most} at most, and gives each back after 1 minute with no run. The spare stays while a run waits or a rented machine has one.\n`;
const max = (machines: string) => `At max, the dispatcher rents ${machines} at once, on spot only, and gives none back for being idle.\n`;
const FILE = "~/.hive/dispatcher/rent-figures.json";
const LEVELS = "hive rent set takes the levels low, moderate, aggressive and max, as in hive rent set low wait 3m.\n";
const FIGURES = "hive rent set low takes the figures wait and most, as in hive rent set low wait 3m.\n";
const VALUES = "hive rent set low wait takes a whole number of minutes from 0 to 60 with m, as in 3m.\n";
const MOSTS = "hive rent set low most takes a whole number from 1 to 32, as in 10.\n";
const SET = '{"moderate":{"wait":7}}\n';

/** Whether a dispatcher runs, or 500 for one that can't answer, or "older" for one of an older hive. */
type Dispatcher = boolean | 500 | "older";

/** Each row is the file of the figures, or null for none, or "a folder" in its place, whether a dispatcher runs, what is given after set, how the command ends, what it says, on stdout when it ends with 0 and else on stderr, and the file then. The test's home folder is ~ in what it says. The level moderate holds. */
const SAYS: [what: string, file: string | null, dispatcher: Dispatcher, given: string[], status: number, says: string, then: string | null][] = [
  ["low wait 3m sets 3 minutes at low alone", null, true, ["low", "wait", "3m"], 0, low("has waited 3 minutes"), '{"low":{"wait":3}}\n'],
  ["moderate wait 3m sets 3 minutes at moderate", null, true, ["moderate", "wait", "3m"], 0, MODERATE, '{"moderate":{"wait":3}}\n'],
  ["aggressive wait 3m sets 3 minutes at aggressive", null, true, ["aggressive", "wait", "3m"], 0, AGGRESSIVE, '{"aggressive":{"wait":3}}\n'],
  ["low wait 0m has no run wait", null, true, ["low", "wait", "0m"], 0, low("waits"), '{"low":{"wait":0}}\n'],
  ["low wait 1m says 1 minute", null, true, ["low", "wait", "1m"], 0, low("has waited 1 minute"), '{"low":{"wait":1}}\n'],
  ["low wait 60m sets the longest time", null, true, ["low", "wait", "60m"], 0, low("has waited 60 minutes"), '{"low":{"wait":60}}\n'],
  ["low wait 10m saves the default too", null, true, ["low", "wait", "10m"], 0, low("has waited 10 minutes"), '{"low":{"wait":10}}\n'],
  ["low wait 3m keeps what is set at another level", SET, true, ["low", "wait", "3m"], 0, low("has waited 3 minutes"), '{"moderate":{"wait":7},"low":{"wait":3}}\n'],
  ["moderate wait 3m replaces what is set there, and keeps the rest", '{"moderate":{"wait":7},"low":{"wait":4}}', true, ["moderate", "wait", "3m"], 0, MODERATE, '{"moderate":{"wait":3},"low":{"wait":4}}\n'],
  ["low wait 3m sets it beside a level with nothing set", '{"low":{}}', true, ["low", "wait", "3m"], 0, low("has waited 3 minutes"), '{"low":{"wait":3}}\n'],
  ["low wait 3m sets it with no dispatcher, and says so", null, false, ["low", "wait", "3m"], 0, `${low("has waited 3 minutes")}No dispatcher is running, so this counts once one runs.\n`, '{"low":{"wait":3}}\n'],
  ["low wait 3m sets it with a dispatcher that can't answer, and says so", null, 500, ["low", "wait", "3m"], 0, `${low("has waited 3 minutes")}The dispatcher didn't say how its machines stand. It answered with 500.\n`, '{"low":{"wait":3}}\n'],
  ["low wait 3m sets it with a dispatcher of an older hive, and says so", null, "older", ["low", "wait", "3m"], 0, `${low("has waited 3 minutes")}The dispatcher is of an older hive, so it doesn't go by the level. Stop it, then start it again.\n`, '{"low":{"wait":3}}\n'],
  ["low most 10 sets 10 at low alone", null, true, ["low", "most", "10"], 0, low("has waited 10 minutes", 10), '{"low":{"most":10}}\n'],
  ["moderate most 10 sets 10 at moderate", null, true, ["moderate", "most", "10"], 0, MODERATE.replace("3 minutes", "5 minutes").replace("8 at most", "10 at most"), '{"moderate":{"most":10}}\n'],
  ["aggressive most 10 sets 10 at aggressive", null, true, ["aggressive", "most", "10"], 0, aggressive(10), '{"aggressive":{"most":10}}\n'],
  ["max most 10 sets 10 at max", null, true, ["max", "most", "10"], 0, max("10 machines"), '{"max":{"most":10}}\n'],
  ["low most 1 sets the least", null, true, ["low", "most", "1"], 0, low("has waited 10 minutes", 1), '{"low":{"most":1}}\n'],
  ["low most 32 sets the most that hive rents", null, true, ["low", "most", "32"], 0, low("has waited 10 minutes", 32), '{"low":{"most":32}}\n'],
  ["max most 1 says 1 machine", null, true, ["max", "most", "1"], 0, max("1 machine"), '{"max":{"most":1}}\n'],
  ["aggressive most 2 sets the least that is above its spare", null, true, ["aggressive", "most", "2"], 0, aggressive(2), '{"aggressive":{"most":2}}\n'],
  ["low most 10 keeps the time that is set there", '{"low":{"wait":3}}', true, ["low", "most", "10"], 0, low("has waited 3 minutes", 10), '{"low":{"wait":3,"most":10}}\n'],
  ...["fast", "constructor", "off", ""].map((level): (typeof SAYS)[number] => [`refuses the level ${JSON.stringify(level)}`, SET, true, [level, "wait", "3m"], 1, LEVELS, SET]),
  ...["burst", "constructor", ""].map((figure): (typeof SAYS)[number] => [`refuses the figure ${JSON.stringify(figure)}`, SET, true, ["low", figure, "3m"], 1, FIGURES, SET]),
  ["refuses a time at max", SET, true, ["max", "wait", "3m"], 1, "hive rent set max takes the figure most, as in hive rent set max most 10.\n", SET],
  ...["61m", "3", "2h", "1.5m", "03m", "-1m", "m", ""].map((time): (typeof SAYS)[number] => [`refuses the time ${JSON.stringify(time)}`, SET, true, ["low", "wait", time], 1, VALUES, SET]),
  ...["0", "33", "-1", "1.5", "10m", "010", ""].map((most): (typeof SAYS)[number] => [`refuses ${JSON.stringify(most)} machines at most`, SET, true, ["low", "most", most], 1, MOSTS, SET]),
  ...["1", "0", "33", "10m"].map((most): (typeof SAYS)[number] => [`refuses ${JSON.stringify(most)} machines at most at aggressive, which has 1 spare`, SET, true, ["aggressive", "most", most], 1, "hive rent set aggressive most takes a whole number from 2 to 32 while the level has 1 spare, as in 10.\n", SET]),
  ...[[], ["low"], ["low", "wait"], ["low", "wait", "3m", "now"]].map((given): (typeof SAYS)[number] => [`prints the usage for ${given.length} arguments`, SET, true, given, 2, `${USAGE}\n`, SET]),
  ...([
    ["{", "it isn't JSON"],
    ["", "it isn't JSON"],
    ["[]", 'it isn\'t an object of levels, as in {"low":{"wait":3}}'],
    ["null", 'it isn\'t an object of levels, as in {"low":{"wait":3}}'],
    ['{"low":3}', 'low in it isn\'t an object of figures, as in {"wait":3}'],
    ['{"low":[]}', 'low in it isn\'t an object of figures, as in {"wait":3}'],
    ['{"max":3}', 'max in it isn\'t an object of figures, as in {"most":10}'],
    ['{"fast":{"wait":3}}', "it has fast, and only low, moderate, aggressive and max have figures that can be set"],
    ['{"constructor":{}}', "it has constructor, and only low, moderate, aggressive and max have figures that can be set"],
    ['{"max":{"wait":3}}', "it has wait at max, where only most can be set"],
    ['{"low":{"wait":3,"burst":9}}', "it has burst at low, where only wait and most can be set"],
    ['{"low":{"constructor":3}}', "it has constructor at low, where only wait and most can be set"],
    ...["61", "-1", "1.5", '"3"', "null"].map((value) => [`{"moderate":{"wait":${value}}}`, `it has ${value} as wait at moderate, which takes a whole number of minutes from 0 to 60`]),
    ...["33", "0", "1.5", '"10"'].map((value) => [`{"low":{"most":${value}}}`, `it has ${value} as most at low, which takes a whole number from 1 to 32`]),
    ...["1", "33"].map((value) => [`{"aggressive":{"most":${value}}}`, `it has ${value} as most at aggressive, which takes a whole number from 2 to 32 while the level has 1 spare`]),
    ['{"low":{"wait":"\\u001b[31m"}}', 'it has "\\u001b[31m" as wait at low, which takes a whole number of minutes from 0 to 60'],
    ['{"\\u001b[31m":{}}', "it has ␛[31m, and only low, moderate, aggressive and max have figures that can be set"],
  ] as [string, string][]).map(([file, why]): (typeof SAYS)[number] => [`low wait 3m is refused while the file has ${JSON.stringify(file)}`, file, true, ["low", "wait", "3m"], 1, `${FILE} can't be used, since ${why}. Put it right, or remove it for hive's own figures.\n`, file]),
  ["low wait 3m is refused while the file can't be read", "a folder", true, ["low", "wait", "3m"], 1, `The figures of the rent levels can't be read from ${FILE}: EISDIR: illegal operation on a directory, read\n`, "a folder"],
];

/** How hive rent set ends with those arguments, with ~ for the test's home folder. */
const rentSet = (given: string[]) =>
  new Promise((resolve) => {
    execFile(process.execPath, [CLI, "rent", "set", ...given], { timeout: LIMIT, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
      const [out, err] = [stdout, stderr].map((text) => text.replaceAll(process.env.HOME!, "~"));
      resolve({ status: error === null ? 0 : error.code, stdout: out, stderr: err });
    });
  });

for (const [what, file, dispatcher, given, status, says, then] of SAYS) {
  test(`hive rent set ${what}`, async (t) => {
    if (dispatcher === false) ownHome(t, "exit 0");
    else await fakeDispatcher(t, (to) => to.writeHead(dispatcher === 500 ? 500 : 200).end(JSON.stringify({ workers: [], waiting: [], ...(dispatcher === "older" ? {} : { renting: { rented: 0, why: null } }) })));
    const [at, level] = [dispatcherFile("rent-figures.json"), dispatcherFile("rent-level")];
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(level, "moderate\n");
    if (file === "a folder") mkdirSync(at);
    else if (file !== null) writeFileSync(at, file);
    assert.deepEqual(await rentSet(given), status === 0 ? { status, stdout: says, stderr: "" } : { status, stdout: "", stderr: says });
    if (then !== "a folder") assert.equal(existsSync(at) ? readFileSync(at, "utf8") : null, then);
    assert.equal(readFileSync(level, "utf8"), "moderate\n", "the level stays");
  });
}

test("hive rent set says so when what is set can't be saved, and the file stays as it was", async (t) => {
  ownHome(t, "exit 0");
  const at = dispatcherFile("rent-figures.json");
  mkdirSync(`${at}.new`, { recursive: true }); // Where it is written before it takes the file's place.
  writeFileSync(at, SET);
  const says = `The figures of the rent levels can't be saved to ${FILE}: EISDIR: illegal operation on a directory, open '${FILE}.new'\n`;
  assert.deepEqual(await rentSet(["low", "wait", "3m"]), { status: 1, stdout: "", stderr: says });
  assert.equal(readFileSync(at, "utf8"), SET);
});
