// Starts hive: rent set, rent reset
// What hive rent set and hive rent reset say, how they end, what they save, and how
// they take over the one idle time that rent-idle can still have. rent-level.test.ts,
// rent-level-rents.test.ts and rent-level-idle.test.ts have how the dispatcher goes by
// a figure that is set.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { USAGE } from "../../src/cli/usage.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { CLI, LIMIT, ownHome, test } from "../dispatching.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";

/** What the command says of low once a run waits that long there, such as `has waited 3 minutes`. */
const low = (waits: string) => `At low, the dispatcher rents a machine for each run that ${waits}, 5 at most, and gives each back after 1 minute with no run.${waits === "waits" ? "" : " A run that no busy machine could take doesn't wait."}\n`;
const MODERATE = "At moderate, the dispatcher rents a machine for each run that has waited 3 minutes, or at once when 5 or more runs wait, 8 at most, and gives each back after 1 minute with no run. A run that no busy machine could take doesn't wait.\n";
const AGGRESSIVE = "At aggressive, the dispatcher rents a machine for each run that has waited 3 minutes and 1 spare, 32 at most, and gives each back after 1 minute with no run. The spare stays while a run waits or a rented machine has one. A run that no busy machine could take doesn't wait.\n";
/** What the command says of moderate and of aggressive when nothing is set there. */
const MODERATE_NOW = MODERATE.replace("3 minutes", "5 minutes");
const AGGRESSIVE_NOW = AGGRESSIVE.replace("has waited 3 minutes", "waits").replace(" A run that no busy machine could take doesn't wait.", "");
/** The same of a level with that idle time in place of 1 minute. */
const idling = (said: string, minutes: string) => said.replace("back after 1 minute with", `back after ${minutes} with`);
const FILE = "~/.hive/dispatcher/rent-figures.json";
const LEVELS = "hive rent set takes the levels low, moderate and aggressive, as in hive rent set low wait 3m.\n";
const FIGURES = "hive rent set low takes the figures wait, idle and burst, as in hive rent set low wait 3m.\n";
const VALUES = "hive rent set low wait takes a whole number of minutes from 0 to 60 with m, as in 3m.\n";
const IDLE_VALUES = "hive rent set low idle takes a whole number of minutes from 1 to 60 with m, as in 5m.\n";
const BURSTS = "hive rent set low burst takes a whole number from 2 to 32 or never, as in 4.\n";
const SET = '{"moderate":{"wait":7}}\n';
const BOTH = '{"moderate":{"wait":7},"low":{"wait":4}}\n';
const EACH_IDLE = '{"low":{"idle":2},"moderate":{"idle":3},"aggressive":{"idle":4}}\n';
/** What the list has when nothing is set. */
const LISTED = "low          wait    10m\nlow          idle    1m\nlow          burst   never\nmoderate     wait    5m\nmoderate     idle    1m\nmoderate     burst   5\naggressive   wait    0m\naggressive   idle    1m\naggressive   burst   never\n";
const RESET_LEVELS = "hive rent reset takes the levels low, moderate and aggressive, as in hive rent reset low wait.\n";
const RESET_FIGURES = "hive rent reset low takes the figures wait, idle and burst, as in hive rent reset low wait.\n";
const NO_IDLE = "~/.hive/dispatcher/rent-idle has no idle time that hive knows. Set one with hive rent idle <time>, as in hive rent idle 1m.\n";
const IDLE_UNREAD = "The idle time can't be read from ~/.hive/dispatcher/rent-idle: EISDIR: illegal operation on a directory, read\n";

/** Whether a dispatcher runs, or 500 for one that can't answer, or "older" for one of an older hive. */
type Dispatcher = boolean | 500 | "older";

/** The file of the figures, or null for none, or "a folder" in its place, whether a dispatcher runs, what is given after set or reset, how the command ends, what it says, on stdout when it ends with 0 and else on stderr, and the file then. The test's home folder is ~ in what it says. The level moderate holds. The row can end with what rent-idle has before and after, as the file of the figures. Without, it isn't there. */
type Row = [what: string, file: string | null, dispatcher: Dispatcher, given: string[], status: number, says: string, then: string | null, idle?: [before: string, after: string | null]];

/** The rows of a command that is refused with those arguments, called `what`, while the file can't be used, one for each way in which it can't. */
const unusable = (what: string, given: string[]): Row[] => [
  [`${what} is refused while the file isn't JSON`, "{", true, given, 1, `${FILE} can't be used, since it isn't JSON. Put it right, or remove it for hive's own figures.\n`, "{"],
  [`${what} is refused while the file has a figure that isn't allowed`, '{"low":{"wait":61}}', true, given, 1, `${FILE} can't be used, since it has 61 as wait at low, which takes a whole number of minutes from 0 to 60. Put it right, or remove it for hive's own figures.\n`, '{"low":{"wait":61}}'],
  [`${what} is refused while the file can't be read`, "a folder", true, given, 1, `The figures of the rent levels can't be read from ${FILE}: EISDIR: illegal operation on a directory, read\n`, "a folder"],
  ...([["", SET], [", also with an idle time set at each level", EACH_IDLE]] as const).map(([also, has]): Row => [`${what} is refused while rent-idle can't be understood${also}`, has, true, given, 1, NO_IDLE, has, ["61\n", "61\n"]]),
  [`${what} is refused while rent-idle can't be read`, null, true, given, 1, IDLE_UNREAD, null, ["a folder", "a folder"]],
];

/** What hive rent set does. */
const SAYS: Row[] = [
  ["alone lists every figure and marks none when none is set", null, true, [], 0, LISTED, null],
  ["alone marks the figure that is set, with the default beside it", '{"low":{"wait":3}}', true, [], 0, LISTED.replace("10m", "3m      you set it, and the default is 10m"), '{"low":{"wait":3}}'],
  ["alone marks each figure that is set", '{"low":{"wait":3},"moderate":{"wait":7},"aggressive":{"wait":60}}', true, [], 0, "low          wait    3m      you set it, and the default is 10m\nlow          idle    1m\nlow          burst   never\nmoderate     wait    7m      you set it, and the default is 5m\nmoderate     idle    1m\nmoderate     burst   5\naggressive   wait    60m     you set it, and the default is 0m\naggressive   idle    1m\naggressive   burst   never\n", '{"low":{"wait":3},"moderate":{"wait":7},"aggressive":{"wait":60}}'],
  ["alone marks a burst that is set, as a number or never", '{"low":{"burst":4},"moderate":{"burst":"never"}}', true, [], 0, "low          wait    10m\nlow          idle    1m\nlow          burst   4       you set it, and the default is never\nmoderate     wait    5m\nmoderate     idle    1m\nmoderate     burst   never   you set it, and the default is 5\naggressive   wait    0m\naggressive   idle    1m\naggressive   burst   never\n", '{"low":{"burst":4},"moderate":{"burst":"never"}}'],
  ["alone marks a figure that is set to its default", '{"low":{"wait":10}}', true, [], 0, LISTED.replace("10m", "10m     you set it, and the default is 10m"), '{"low":{"wait":10}}'],
  ["alone marks nothing of a level with nothing set", '{"low":{}}', true, [], 0, LISTED, '{"low":{}}'],
  ["alone lists the figures with no dispatcher, and says nothing of it", SET, false, [], 0, LISTED.replace("5m", "7m      you set it, and the default is 5m"), SET],
  ["alone marks the time of rent-idle at each level that has none of its own, and leaves both files", '{"low":{"idle":2}}', true, [], 0, LISTED.replace("low          idle    1m", "low          idle    2m      you set it, and the default is 1m").replaceAll("idle    1m\n", "idle    5m      you set it, and the default is 1m\n"), '{"low":{"idle":2}}', ["5\n", "5\n"]],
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
  ["low idle 5m sets 5 minutes at low alone", null, true, ["low", "idle", "5m"], 0, idling(low("has waited 10 minutes"), "5 minutes"), '{"low":{"idle":5}}\n'],
  ["moderate idle 5m sets 5 minutes at moderate", null, true, ["moderate", "idle", "5m"], 0, idling(MODERATE_NOW, "5 minutes"), '{"moderate":{"idle":5}}\n'],
  ["aggressive idle 5m sets 5 minutes at aggressive", null, true, ["aggressive", "idle", "5m"], 0, idling(AGGRESSIVE_NOW, "5 minutes"), '{"aggressive":{"idle":5}}\n'],
  ["low idle 1m sets the shortest time", null, true, ["low", "idle", "1m"], 0, low("has waited 10 minutes"), '{"low":{"idle":1}}\n'],
  ["low idle 60m sets the longest time", null, true, ["low", "idle", "60m"], 0, idling(low("has waited 10 minutes"), "60 minutes"), '{"low":{"idle":60}}\n'],
  ["low idle 5m keeps for how long a run waits there", '{"low":{"wait":3}}', true, ["low", "idle", "5m"], 0, idling(low("has waited 3 minutes"), "5 minutes"), '{"low":{"wait":3,"idle":5}}\n'],
  ["low wait 3m takes the time of rent-idle over for the three levels, and removes that file", null, true, ["low", "wait", "3m"], 0, idling(low("has waited 3 minutes"), "5 minutes"), '{"low":{"idle":5,"wait":3},"moderate":{"idle":5},"aggressive":{"idle":5}}\n', ["5\n", null]],
  ["low wait 3m leaves a level its own idle time as it takes that of rent-idle over", '{"aggressive":{"idle":2}}', true, ["low", "wait", "3m"], 0, idling(low("has waited 3 minutes"), "5 minutes"), '{"aggressive":{"idle":2},"low":{"idle":5,"wait":3},"moderate":{"idle":5}}\n', ["5\n", null]],
  ["low burst 4 takes the time of rent-idle over too", null, true, ["low", "burst", "4"], 0, idling(low("has waited 10 minutes, or at once when 4 or more runs wait"), "5 minutes"), '{"low":{"idle":5,"burst":4},"moderate":{"idle":5},"aggressive":{"idle":5}}\n', ["5\n", null]],
  ["low idle 3m leaves moderate and aggressive the time of rent-idle", null, true, ["low", "idle", "3m"], 0, idling(low("has waited 10 minutes"), "3 minutes"), '{"low":{"idle":3},"moderate":{"idle":5},"aggressive":{"idle":5}}\n', ["5\n", null]],
  ...unusable("low wait 3m", ["low", "wait", "3m"]).slice(-3),
  ...["fast", "constructor", "max", "off", ""].map((level): Row => [`refuses the level ${JSON.stringify(level)}`, SET, true, [level, "wait", "3m"], 1, LEVELS, SET]),
  ...["most", "constructor", ""].map((figure): Row => [`refuses the figure ${JSON.stringify(figure)}`, SET, true, ["low", figure, "3m"], 1, FIGURES, SET]),
  ["refuses the level max for burst too", SET, true, ["max", "burst", "4"], 1, LEVELS, SET],
  ...["61m", "3", "2h", "1.5m", "03m", "-1m", "m", "never", ""].map((time): Row => [`refuses the time ${JSON.stringify(time)}`, SET, true, ["low", "wait", time], 1, VALUES, SET]),
  ...["0m", "61m", "5", "never", ""].map((time): Row => [`refuses the idle time ${JSON.stringify(time)}`, SET, true, ["low", "idle", time], 1, IDLE_VALUES, SET, ["5\n", "5\n"]]),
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
    ['{"low":{"wait":3,"most":9}}', "it has most at low, where only wait, idle and burst can be set"],
    ['{"low":{"constructor":3}}', "it has constructor at low, where only wait, idle and burst can be set"],
    ...["61", "-1", "1.5", '"3"', '"never"', "null"].map((value) => [`{"moderate":{"wait":${value}}}`, `it has ${value} as wait at moderate, which takes a whole number of minutes from 0 to 60`]),
    ...["0", "61", '"never"'].map((value) => [`{"low":{"idle":${value}}}`, `it has ${value} as idle at low, which takes a whole number of minutes from 1 to 60`]),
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
  ["moderate wait puts it back at moderate alone", BOTH, true, ["moderate", "wait"], 0, MODERATE_NOW, '{"low":{"wait":4}}\n'],
  ["aggressive wait puts it back at aggressive alone", '{"low":{"wait":4},"aggressive":{"wait":3}}', true, ["aggressive", "wait"], 0, AGGRESSIVE_NOW, '{"low":{"wait":4}}\n'],
  ["low idle puts it back, and keeps for how long a run waits there", '{"low":{"wait":4,"idle":5}}', true, ["low", "idle"], 0, low("has waited 4 minutes"), '{"low":{"wait":4}}\n'],
  ["low idle leaves moderate and aggressive the time of rent-idle, and removes that file", null, true, ["low", "idle"], 0, low("has waited 10 minutes"), '{"moderate":{"idle":5},"aggressive":{"idle":5}}\n', ["5\n", null]],
  ["low puts all of low's back, and leaves moderate and aggressive the time of rent-idle", '{"low":{"wait":4}}', true, ["low"], 0, low("has waited 10 minutes"), '{"moderate":{"idle":5},"aggressive":{"idle":5}}\n', ["5\n", null]],
  ["low wait leaves both files as they are when no wait is set there", null, true, ["low", "wait"], 0, idling(low("has waited 10 minutes"), "5 minutes"), null, ["5\n", "5\n"]],
  ["moderate burst puts it back, and keeps the time that is set there", '{"moderate":{"wait":3,"burst":"never"}}', true, ["moderate", "burst"], 0, MODERATE, '{"moderate":{"wait":3}}\n'],
  ["low puts back a burst along with the time", '{"moderate":{"wait":7},"low":{"wait":4,"burst":4}}', true, ["low"], 0, low("has waited 10 minutes"), SET],
  ...[["low", "wait"], ["low"]].flatMap((given): Row[] => [
    [`${given.join(" ")} leaves the file as it is when nothing is set there`, '{ "moderate": {"wait": 7} }', true, given, 0, low("has waited 10 minutes"), '{ "moderate": {"wait": 7} }'],
    [`${given.join(" ")} makes no file when there is none`, null, true, given, 0, low("has waited 10 minutes"), null],
  ]),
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

for (const [command, [what, file, dispatcher, given, status, says, then, idle]] of [...SAYS.map((row) => ["set", row] as const), ...RESETS.map((row) => ["reset", row] as const)]) {
  test(`hive rent ${command} ${what}`, async (t) => {
    if (dispatcher === false) ownHome(t, "exit 0");
    else await fakeDispatcher(t, (to) => to.writeHead(dispatcher === 500 ? 500 : 200).end(JSON.stringify({ workers: [], waiting: [], ...(dispatcher === "older" ? {} : { renting: { rented: 0, why: null } }) })));
    const [at, idleAt, level] = [dispatcherFile("rent-figures.json"), dispatcherFile("rent-idle"), dispatcherFile("rent-level")];
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(level, "moderate\n");
    const [idleBefore, idleAfter] = idle ?? [null, null];
    for (const [one, before] of [[at, file], [idleAt, idleBefore]] as const) {
      if (before === "a folder") mkdirSync(one);
      else if (before !== null) writeFileSync(one, before);
    }
    assert.deepEqual(await rent(command, given), status === 0 ? { status, stdout: says, stderr: "" } : { status, stdout: "", stderr: says });
    const has = (one: string) => (!existsSync(one) ? null : statSync(one).isDirectory() ? "a folder" : readFileSync(one, "utf8"));
    assert.deepEqual([has(at), has(idleAt)], [then, idleAfter]);
    assert.equal(readFileSync(level, "utf8"), "moderate\n", "the level stays");
  });
}

for (const [command, ...given] of [["set", "low", "wait", "3m"], ["reset", "moderate", "wait"]] as const) {
  test(`hive rent ${command} says so when the file can't be saved, and it stays as it was, with rent-idle`, async (t) => {
    ownHome(t, "exit 0");
    const [at, idleAt] = [dispatcherFile("rent-figures.json"), dispatcherFile("rent-idle")];
    mkdirSync(`${at}.new`, { recursive: true }); // Where it is written before it takes the file's place.
    writeFileSync(at, SET);
    writeFileSync(idleAt, "5\n");
    const says = `The figures of the rent levels can't be saved to ${FILE}: EISDIR: illegal operation on a directory, open '${FILE}.new'\n`;
    assert.deepEqual(await rent(command, given), { status: 1, stdout: "", stderr: says });
    assert.deepEqual([at, idleAt].map((one) => readFileSync(one, "utf8")), [SET, "5\n"]);
  });
}
