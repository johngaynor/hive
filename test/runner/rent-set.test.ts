// Starts hive: rent set
// What hive rent set says, how it ends, and what it saves. rent-level.test.ts and
// rent-level-rents.test.ts have how the dispatcher goes by a figure that is set.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { USAGE } from "../../src/cli/usage.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { CLI, LIMIT, ownHome, test } from "../dispatching.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";

/** What the command says of low once a run waits that long there, such as `has waited 3 minutes`. */
const low = (waits: string) => `At low, the dispatcher rents a machine for each run that ${waits}, 5 at most, and gives each back after 1 minute with no run.${waits === "waits" ? "" : " A run that no busy machine could take doesn't wait."}\n`;
const MODERATE = "At moderate, the dispatcher rents a machine for each run that has waited 3 minutes, or at once when 5 or more runs wait, 8 at most, and gives each back after 1 minute with no run. A run that no busy machine could take doesn't wait.\n";
const AGGRESSIVE = "At aggressive, the dispatcher rents a machine for each run that has waited 3 minutes and 1 spare, 32 at most, and gives each back after 1 minute with no run. The spare stays while a run waits or a rented machine has one. A run that no busy machine could take doesn't wait.\n";
const FILE = "~/.hive/dispatcher/rent-figures.json";
const LEVELS = "hive rent set takes the levels low, moderate and aggressive, as in hive rent set low wait 3m.\n";
const FIGURES = "hive rent set low takes the figures wait and burst, as in hive rent set low wait 3m.\n";
const VALUES = "hive rent set low wait takes a whole number of minutes from 0 to 60 with m, as in 3m.\n";
const BURSTS = "hive rent set low burst takes a whole number from 2 to 32 or never, as in 4.\n";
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
  ["low burst 4 sets 4 runs at low alone", null, true, ["low", "burst", "4"], 0, low("has waited 10 minutes, or at once when 4 or more runs wait"), '{"low":{"burst":4}}\n'],
  ["moderate burst 2 sets the fewest runs, beside the time that is set there", '{"moderate":{"wait":3}}', true, ["moderate", "burst", "2"], 0, MODERATE.replace("5 or more", "2 or more"), '{"moderate":{"wait":3,"burst":2}}\n'],
  ["aggressive burst 32 sets the most runs, beside the time that is set there", '{"aggressive":{"wait":3}}', true, ["aggressive", "burst", "32"], 0, AGGRESSIVE.replace("3 minutes and", "3 minutes, or at once when 32 or more runs wait, and"), '{"aggressive":{"wait":3,"burst":32}}\n'],
  ["moderate burst never has each run wait, however many do", '{"moderate":{"wait":3}}', true, ["moderate", "burst", "never"], 0, MODERATE.replace(", or at once when 5 or more runs wait", ""), '{"moderate":{"wait":3,"burst":"never"}}\n'],
  ["low wait 3m sets it with no dispatcher, and says so", null, false, ["low", "wait", "3m"], 0, `${low("has waited 3 minutes")}No dispatcher is running, so this counts once one runs.\n`, '{"low":{"wait":3}}\n'],
  ["low wait 3m sets it with a dispatcher that can't answer, and says so", null, 500, ["low", "wait", "3m"], 0, `${low("has waited 3 minutes")}The dispatcher didn't say how its machines stand. It answered with 500.\n`, '{"low":{"wait":3}}\n'],
  ["low wait 3m sets it with a dispatcher of an older hive, and says so", null, "older", ["low", "wait", "3m"], 0, `${low("has waited 3 minutes")}The dispatcher is of an older hive, so it doesn't go by the level. Stop it, then start it again.\n`, '{"low":{"wait":3}}\n'],
  ...["fast", "constructor", "max", "off", ""].map((level): (typeof SAYS)[number] => [`refuses the level ${JSON.stringify(level)}`, SET, true, [level, "wait", "3m"], 1, LEVELS, SET]),
  ...["most", "constructor", ""].map((figure): (typeof SAYS)[number] => [`refuses the figure ${JSON.stringify(figure)}`, SET, true, ["low", figure, "3m"], 1, FIGURES, SET]),
  ["refuses the level max for burst too", SET, true, ["max", "burst", "4"], 1, LEVELS, SET],
  ...["61m", "3", "2h", "1.5m", "03m", "-1m", "m", "never", ""].map((time): (typeof SAYS)[number] => [`refuses the time ${JSON.stringify(time)}`, SET, true, ["low", "wait", time], 1, VALUES, SET]),
  ...["1", "33", "04", "4m", "1.5", "Never", ""].map((many): (typeof SAYS)[number] => [`refuses the burst ${JSON.stringify(many)}`, SET, true, ["low", "burst", many], 1, BURSTS, SET]),
  ...[[], ["low"], ["low", "wait"], ["low", "wait", "3m", "now"]].map((given): (typeof SAYS)[number] => [`prints the usage for ${given.length} arguments`, SET, true, given, 2, `${USAGE}\n`, SET]),
  ...([
    ["{", "it isn't JSON"],
    ["", "it isn't JSON"],
    ["[]", 'it isn\'t an object of levels, as in {"low":{"wait":3}}'],
    ["null", 'it isn\'t an object of levels, as in {"low":{"wait":3}}'],
    ['{"low":3}', 'low in it isn\'t an object of figures, as in {"wait":3}'],
    ['{"low":[]}', 'low in it isn\'t an object of figures, as in {"wait":3}'],
    ['{"fast":{"wait":3}}', "it has fast, and only low, moderate and aggressive have figures that can be set"],
    ['{"constructor":{}}', "it has constructor, and only low, moderate and aggressive have figures that can be set"],
    ['{"max":{"wait":3}}', "it has max, and only low, moderate and aggressive have figures that can be set"],
    ['{"low":{"wait":3,"most":9}}', "it has most at low, where only wait and burst can be set"],
    ['{"low":{"constructor":3}}', "it has constructor at low, where only wait and burst can be set"],
    ...["61", "-1", "1.5", '"3"', '"never"', "null"].map((value) => [`{"moderate":{"wait":${value}}}`, `it has ${value} as wait at moderate, which takes a whole number of minutes from 0 to 60`]),
    ...["1", "33", "2.5", '"4"', "null"].map((value) => [`{"moderate":{"burst":${value}}}`, `it has ${value} as burst at moderate, which takes a whole number from 2 to 32 or never`]),
    ['{"low":{"wait":"\\u001b[31m"}}', 'it has "\\u001b[31m" as wait at low, which takes a whole number of minutes from 0 to 60'],
    ['{"\\u001b[31m":{}}', "it has ␛[31m, and only low, moderate and aggressive have figures that can be set"],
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
