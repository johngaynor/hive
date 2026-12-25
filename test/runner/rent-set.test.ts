// Starts hive: rent set, rent reset
// What hive rent set and hive rent reset say, how they end, and what they save.
// rent-level.test.ts and rent-level-rents.test.ts have how the dispatcher goes by a
// figure that is set.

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
/** What the command says of a level with those spares, such as ` and 2 spares`, from what it says of it with none. */
const withSpares = (said: string, beside: string) => said.replace(/(?=, \d+ at most)/, beside).replace("with no run.", `with no run. The ${beside.endsWith("spares") ? "spares stay" : "spare stays"} while a run waits or a rented machine has one.`);
const LOW_BY_DEFAULT = low("has waited 10 minutes");
const MODERATE_BY_DEFAULT = MODERATE.replace("3 minutes", "5 minutes");
const AGGRESSIVE_WITH_8 = "At aggressive, the dispatcher rents a machine for each run that waits and 8 spares, 32 at most, and gives each back after 1 minute with no run. The spares stay while a run waits or a rented machine has one.\n";
const FILE = "~/.hive/dispatcher/rent-figures.json";
const LEVELS = "hive rent set takes the levels low, moderate and aggressive, as in hive rent set low wait 3m.\n";
const FIGURES = "hive rent set low takes the figures wait, burst and spares, as in hive rent set low wait 3m.\n";
const VALUES = "hive rent set low wait takes a whole number of minutes from 0 to 60 with m, as in 3m.\n";
const BURSTS = "hive rent set low burst takes a whole number from 2 to 32 or never, as in 4.\n";
/** Which spares each level takes, by its most. */
const SPARES = {
  low: "a whole number from 0 to 4 while its most is 5",
  moderate: "a whole number from 0 to 7 while its most is 8",
  aggressive: "a whole number from 0 to 8",
};
const SET = '{"moderate":{"wait":7}}\n';
const BOTH = '{"moderate":{"wait":7},"low":{"wait":4}}\n';
/** What the list has when nothing is set. */
const LISTED = "low          wait     10m\nlow          burst    never\nlow          spares   0\nmoderate     wait     5m\nmoderate     burst    5\nmoderate     spares   0\naggressive   wait     0m\naggressive   burst    never\naggressive   spares   1\n";
const RESET_LEVELS = "hive rent reset takes the levels low, moderate and aggressive, as in hive rent reset low wait.\n";
const RESET_FIGURES = "hive rent reset low takes the figures wait, burst and spares, as in hive rent reset low wait.\n";

/** Whether a dispatcher runs, or 500 for one that can't answer, or "older" for one of an older hive. */
type Dispatcher = boolean | 500 | "older";

/** The file of the figures, or null for none, or "a folder" in its place, whether a dispatcher runs, what is given after set or reset, how the command ends, what it says, on stdout when it ends with 0 and else on stderr, and the file then. The test's home folder is ~ in what it says. The level moderate holds. */
type Row = [what: string, file: string | null, dispatcher: Dispatcher, given: string[], status: number, says: string, then: string | null];

/** The rows of a command that is refused with those arguments, called `what`, while the file can't be used, one for each way in which it can't. */
const unusable = (what: string, given: string[]): Row[] => [
  [`${what} is refused while the file isn't JSON`, "{", true, given, 1, `${FILE} can't be used, since it isn't JSON. Put it right, or remove it for hive's own figures.\n`, "{"],
  [`${what} is refused while the file has a figure that isn't allowed`, '{"low":{"wait":61}}', true, given, 1, `${FILE} can't be used, since it has 61 as wait at low, which takes a whole number of minutes from 0 to 60. Put it right, or remove it for hive's own figures.\n`, '{"low":{"wait":61}}'],
  [`${what} is refused while the file can't be read`, "a folder", true, given, 1, `The figures of the rent levels can't be read from ${FILE}: EISDIR: illegal operation on a directory, read\n`, "a folder"],
];

/** What hive rent set does. */
const SAYS: Row[] = [
  ["alone lists every figure and marks none when none is set", null, true, [], 0, LISTED, null],
  ["alone marks the figure that is set, with the default beside it", '{"low":{"wait":3}}', true, [], 0, LISTED.replace("10m", "3m      you set it, and the default is 10m"), '{"low":{"wait":3}}'],
  ["alone marks each figure that is set", '{"low":{"wait":3},"moderate":{"wait":7},"aggressive":{"wait":60}}', true, [], 0, "low          wait     3m      you set it, and the default is 10m\nlow          burst    never\nlow          spares   0\nmoderate     wait     7m      you set it, and the default is 5m\nmoderate     burst    5\nmoderate     spares   0\naggressive   wait     60m     you set it, and the default is 0m\naggressive   burst    never\naggressive   spares   1\n", '{"low":{"wait":3},"moderate":{"wait":7},"aggressive":{"wait":60}}'],
  ["alone marks a burst that is set, as a number or never", '{"low":{"burst":4},"moderate":{"burst":"never"}}', true, [], 0, "low          wait     10m\nlow          burst    4       you set it, and the default is never\nlow          spares   0\nmoderate     wait     5m\nmoderate     burst    never   you set it, and the default is 5\nmoderate     spares   0\naggressive   wait     0m\naggressive   burst    never\naggressive   spares   1\n", '{"low":{"burst":4},"moderate":{"burst":"never"}}'],
  ["alone marks the spares that are set, with the default beside them", '{"low":{"spares":2},"aggressive":{"spares":8}}', true, [], 0, "low          wait     10m\nlow          burst    never\nlow          spares   2       you set it, and the default is 0\nmoderate     wait     5m\nmoderate     burst    5\nmoderate     spares   0\naggressive   wait     0m\naggressive   burst    never\naggressive   spares   8       you set it, and the default is 1\n", '{"low":{"spares":2},"aggressive":{"spares":8}}'],
  ["alone marks a figure that is set to its default", '{"low":{"wait":10}}', true, [], 0, LISTED.replace("10m", "10m     you set it, and the default is 10m"), '{"low":{"wait":10}}'],
  ["alone marks nothing of a level with nothing set", '{"low":{}}', true, [], 0, LISTED, '{"low":{}}'],
  ["alone lists the figures with no dispatcher, and says nothing of it", SET, false, [], 0, LISTED.replace("5m", "7m      you set it, and the default is 5m"), SET],
  ...unusable("alone", []),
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
  ["low spares 2 sets 2 spares at low alone", null, true, ["low", "spares", "2"], 0, withSpares(LOW_BY_DEFAULT, " and 2 spares"), '{"low":{"spares":2}}\n'],
  ["low spares 0 saves the default too", null, true, ["low", "spares", "0"], 0, LOW_BY_DEFAULT, '{"low":{"spares":0}}\n'],
  ["low spares 4 sets as many as its most of 5 allows", null, true, ["low", "spares", "4"], 0, withSpares(LOW_BY_DEFAULT, " and 4 spares"), '{"low":{"spares":4}}\n'],
  ["low spares 2 keeps the time that is set there", '{"low":{"wait":3}}', true, ["low", "spares", "2"], 0, withSpares(low("has waited 3 minutes"), " and 2 spares"), '{"low":{"wait":3,"spares":2}}\n'],
  ["moderate spares 1 sets a spare, which doesn't read as one of the runs that wait at once", null, true, ["moderate", "spares", "1"], 0, withSpares(MODERATE_BY_DEFAULT, ", and 1 spare"), '{"moderate":{"spares":1}}\n'],
  ["moderate spares 2 sets 2 spares at moderate", null, true, ["moderate", "spares", "2"], 0, withSpares(MODERATE_BY_DEFAULT, ", and 2 spares"), '{"moderate":{"spares":2}}\n'],
  ["aggressive spares 8 sets the most spares", null, true, ["aggressive", "spares", "8"], 0, AGGRESSIVE_WITH_8, '{"aggressive":{"spares":8}}\n'],
  ...["max", "off"].map((level): Row => [`refuses spares at ${level}`, SET, true, [level, "spares", "2"], 1, LEVELS, SET]),
  ...([["low", "5"], ["moderate", "8"], ["aggressive", "9"], ...["-1", "1.5", "02", "2m", ""].map((value) => ["low", value])] as [keyof typeof SPARES, string][]).map(([level, value]): Row => [`refuses ${JSON.stringify(value)} spares at ${level}`, SET, true, [level, "spares", value], 1, `hive rent set ${level} spares takes ${SPARES[level]}, as in 2.\n`, SET]),
  ...["fast", "constructor", "max", "off", ""].map((level): Row => [`refuses the level ${JSON.stringify(level)}`, SET, true, [level, "wait", "3m"], 1, LEVELS, SET]),
  ...["most", "constructor", ""].map((figure): Row => [`refuses the figure ${JSON.stringify(figure)}`, SET, true, ["low", figure, "3m"], 1, FIGURES, SET]),
  ["refuses the level max for burst too", SET, true, ["max", "burst", "4"], 1, LEVELS, SET],
  ...["61m", "3", "2h", "1.5m", "03m", "-1m", "m", "never", ""].map((time): Row => [`refuses the time ${JSON.stringify(time)}`, SET, true, ["low", "wait", time], 1, VALUES, SET]),
  ...["1", "33", "04", "4m", "1.5", "Never", ""].map((many): Row => [`refuses the burst ${JSON.stringify(many)}`, SET, true, ["low", "burst", many], 1, BURSTS, SET]),
  ...[["low"], ["low", "wait"], ["low", "wait", "3m", "now"]].map((given): Row => [`prints the usage for ${given.length} arguments`, SET, true, given, 2, `${USAGE}\n`, SET]),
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
    ['{"low":{"wait":3,"most":9}}', "it has most at low, where only wait, burst and spares can be set"],
    ['{"low":{"constructor":3}}', "it has constructor at low, where only wait, burst and spares can be set"],
    ['{"low":{"spares":5}}', `it has 5 as spares at low, which takes ${SPARES.low}`],
    ['{"aggressive":{"spares":9}}', `it has 9 as spares at aggressive, which takes ${SPARES.aggressive}`],
    ['{"low":{"spares":"2"}}', `it has "2" as spares at low, which takes ${SPARES.low}`],
    ...["61", "-1", "1.5", '"3"', '"never"', "null"].map((value) => [`{"moderate":{"wait":${value}}}`, `it has ${value} as wait at moderate, which takes a whole number of minutes from 0 to 60`]),
    ...["1", "33", "2.5", '"4"', "null"].map((value) => [`{"moderate":{"burst":${value}}}`, `it has ${value} as burst at moderate, which takes a whole number from 2 to 32 or never`]),
    ['{"low":{"wait":"\\u001b[31m"}}', 'it has "\\u001b[31m" as wait at low, which takes a whole number of minutes from 0 to 60'],
    ['{"\\u001b[31m":{}}', "it has ␛[31m, and only low, moderate and aggressive have figures that can be set"],
  ] as [string, string][]).map(([file, why]): Row => [`low wait 3m is refused while the file has ${JSON.stringify(file)}`, file, true, ["low", "wait", "3m"], 1, `${FILE} can't be used, since ${why}. Put it right, or remove it for hive's own figures.\n`, file]),
  ["low wait 3m is refused while the file can't be read", "a folder", true, ["low", "wait", "3m"], 1, `The figures of the rent levels can't be read from ${FILE}: EISDIR: illegal operation on a directory, read\n`, "a folder"],
];

/** What hive rent reset does. */
const RESETS: Row[] = [
  ["low wait puts it back, and keeps what is set at another level", BOTH, true, ["low", "wait"], 0, low("has waited 10 minutes"), SET],
  ["low puts all of low's back, and keeps what is set at another level", BOTH, true, ["low"], 0, low("has waited 10 minutes"), SET],
  ["low wait leaves the file with nothing in it when nothing else is set", '{"low":{"wait":3}}', true, ["low", "wait"], 0, low("has waited 10 minutes"), "{}\n"],
  ["moderate wait puts it back at moderate alone", BOTH, true, ["moderate", "wait"], 0, MODERATE.replace("3 minutes", "5 minutes"), '{"low":{"wait":4}}\n'],
  ["aggressive wait puts it back at aggressive alone", '{"low":{"wait":4},"aggressive":{"wait":3}}', true, ["aggressive", "wait"], 0, AGGRESSIVE.replace("has waited 3 minutes", "waits").replace(" A run that no busy machine could take doesn't wait.", ""), '{"low":{"wait":4}}\n'],
  ["moderate burst puts it back, and keeps the time that is set there", '{"moderate":{"wait":3,"burst":"never"}}', true, ["moderate", "burst"], 0, MODERATE, '{"moderate":{"wait":3}}\n'],
  ["low puts back a burst along with the time", '{"moderate":{"wait":7},"low":{"wait":4,"burst":4}}', true, ["low"], 0, low("has waited 10 minutes"), SET],
  ...[["low", "wait"], ["low"]].flatMap((given): Row[] => [
    [`${given.join(" ")} leaves the file as it is when nothing is set there`, '{ "moderate": {"wait": 7} }', true, given, 0, low("has waited 10 minutes"), '{ "moderate": {"wait": 7} }'],
    [`${given.join(" ")} makes no file when there is none`, null, true, given, 0, low("has waited 10 minutes"), null],
  ]),
  ["low spares puts them back, and keeps the time that is set there", '{"low":{"wait":3,"spares":2}}', true, ["low", "spares"], 0, low("has waited 3 minutes"), '{"low":{"wait":3}}\n'],
  ["low wait puts it back, and keeps the spares that are set there", '{"low":{"wait":3,"spares":2}}', true, ["low", "wait"], 0, withSpares(LOW_BY_DEFAULT, " and 2 spares"), '{"low":{"spares":2}}\n'],
  ["low puts the time and the spares back", '{"low":{"wait":3,"spares":2},"moderate":{"wait":7}}', true, ["low"], 0, LOW_BY_DEFAULT, SET],
  ["aggressive spares puts them back to 1", '{"aggressive":{"wait":3,"spares":0}}', true, ["aggressive", "spares"], 0, AGGRESSIVE, '{"aggressive":{"wait":3}}\n'],
  ["low wait puts it back with no dispatcher, and says so", BOTH, false, ["low", "wait"], 0, `${low("has waited 10 minutes")}No dispatcher is running, so this counts once one runs.\n`, SET],
  ...["fast", "constructor", "max", "off", ""].flatMap((level) => [[level, "wait"], [level]].map((given): Row => [`refuses the level ${JSON.stringify(level)}${given.length === 1 ? " alone" : ""}`, SET, true, given, 1, RESET_LEVELS, SET])),
  ...["most", "constructor", ""].map((figure): Row => [`refuses the figure ${JSON.stringify(figure)}`, BOTH, true, ["low", figure], 1, RESET_FIGURES, BOTH]),
  ...[[], ["low", "wait", "3m"]].map((given): Row => [`prints the usage for ${given.length} arguments`, BOTH, true, given, 2, `${USAGE}\n`, BOTH]),
  ...unusable("low wait", ["low", "wait"]),
  ...unusable("low", ["low"]),
];

/** How that command of hive rent, which is set or reset, ends with those arguments, with ~ for the test's home folder. */
const rent = (command: string, given: string[]) =>
  new Promise((resolve) => {
    execFile(process.execPath, [CLI, "rent", command, ...given], { timeout: LIMIT, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
      const [out, err] = [stdout, stderr].map((text) => text.replaceAll(process.env.HOME!, "~"));
      resolve({ status: error === null ? 0 : error.code, stdout: out, stderr: err });
    });
  });

for (const [command, [what, file, dispatcher, given, status, says, then]] of [...SAYS.map((row) => ["set", row] as const), ...RESETS.map((row) => ["reset", row] as const)]) {
  test(`hive rent ${command} ${what}`, async (t) => {
    if (dispatcher === false) ownHome(t, "exit 0");
    else await fakeDispatcher(t, (to) => to.writeHead(dispatcher === 500 ? 500 : 200).end(JSON.stringify({ workers: [], waiting: [], ...(dispatcher === "older" ? {} : { renting: { rented: 0, why: null } }) })));
    const [at, level] = [dispatcherFile("rent-figures.json"), dispatcherFile("rent-level")];
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(level, "moderate\n");
    if (file === "a folder") mkdirSync(at);
    else if (file !== null) writeFileSync(at, file);
    assert.deepEqual(await rent(command, given), status === 0 ? { status, stdout: says, stderr: "" } : { status, stdout: "", stderr: says });
    if (then !== "a folder") assert.equal(existsSync(at) ? readFileSync(at, "utf8") : null, then);
    assert.equal(readFileSync(level, "utf8"), "moderate\n", "the level stays");
  });
}

for (const [command, ...given] of [["set", "low", "wait", "3m"], ["reset", "moderate", "wait"]] as const) {
  test(`hive rent ${command} says so when the file can't be saved, and it stays as it was`, async (t) => {
    ownHome(t, "exit 0");
    const at = dispatcherFile("rent-figures.json");
    mkdirSync(`${at}.new`, { recursive: true }); // Where it is written before it takes the file's place.
    writeFileSync(at, SET);
    const says = `The figures of the rent levels can't be saved to ${FILE}: EISDIR: illegal operation on a directory, open '${FILE}.new'\n`;
    assert.deepEqual(await rent(command, given), { status: 1, stdout: "", stderr: says });
    assert.equal(readFileSync(at, "utf8"), SET);
  });
}
