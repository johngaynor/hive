// Starts hive: rent set, rent reset
// What hive rent set and hive rent reset say, how they end, what they save, and how
// they take over the one idle time that rent-idle can still have, and the one setting
// of the shards that rent-shards can. rent-level.test.ts, rent-level-rents.test.ts,
// rent-level-idle.test.ts, rent-level-max.test.ts and rent-spike-rents.test.ts have how
// the dispatcher goes by a figure that is set, and rent-shards-rents.test.ts how hive
// test goes by the shards.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { USAGE } from "../../src/cli/usage.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { CLI, LIMIT, ownHome, test } from "../dispatching.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";

/** What the command says of low once a run waits that long there, such as `has waited 3 minutes`, and so many machines are rented at most. */
const low = (waits: string, most = 5) => `At low, the dispatcher rents a machine for each run or shard that ${waits}, ${most} at most, and gives each back after 1 minute with no run.${waits === "waits" ? "" : " A run or shard that no busy machine could take doesn't wait."}\n`;
const MODERATE = "At moderate, the dispatcher rents a machine for each run or shard that has waited 3 minutes, or at once when 5 or more runs wait, 8 at most, and gives each back after 1 minute with no run. A run or shard that no busy machine could take doesn't wait.\n";
const AGGRESSIVE = "At aggressive, the dispatcher rents a machine for each run or shard that has waited 3 minutes and 1 spare, 32 at most, and gives each back after 1 minute with no run. The spare stays while a run waits or a rented machine has one. A run or shard that no busy machine could take doesn't wait.\n";
/** What the command says of a level with those spares, such as ` and 2 spares`, from what it says of it with none. */
const withSpares = (said: string, beside: string) => said.replace(/(?=, \d+ at most)/, beside).replace("with no run.", `with no run. The ${beside.endsWith("spares") ? "spares stay" : "spare stays"} while a run waits or a rented machine has one.`);
/** What the command says of a level with a dispatcher that doesn't rent for each shard, from what it says of it with any other. */
const runsAlone = (said: string) => said.replaceAll("run or shard", "run");
const LOW_BY_DEFAULT = low("has waited 10 minutes");
const AGGRESSIVE_WITH_8 = "At aggressive, the dispatcher rents a machine for each run or shard that waits and 8 spares, 32 at most, and gives each back after 1 minute with no run. The spares stay while a run waits or a rented machine has one.\n";
/** The same with so many machines at most, and with the time that a run waits by default. */
const aggressive = (most: number) => `At aggressive, the dispatcher rents a machine for each run or shard that waits and 1 spare, ${most} at most, and gives each back after 1 minute with no run. The spare stays while a run waits or a rented machine has one.\n`;
const max = (machines: string) => `At max, the dispatcher rents ${machines} at once, on spot only, and gives none back for being idle.\n`;
/** What the command says of moderate and of aggressive when nothing is set there. */
const MODERATE_NOW = MODERATE.replace("3 minutes", "5 minutes");
const AGGRESSIVE_NOW = aggressive(32);
/** The same of a level with that idle time in place of 1 minute. */
const idling = (said: string, minutes: string) => said.replace("back after 1 minute with", `back after ${minutes} with`);
const FILE = "~/.hive/dispatcher/rent-figures.json";
const LEVELS = "hive rent set takes the levels low, moderate, aggressive, max and off, as in hive rent set low wait 3m.\n";
const FIGURES = "hive rent set low takes the figures wait, idle, burst, most, spares and shards, as in hive rent set low wait 3m.\n";
const AT_MAX = "hive rent set max takes the figures most and shards, as in hive rent set max most 10.\n";
const AT_OFF = "hive rent set off takes the figure shards, as in hive rent set off shards 8.\n";
const VALUES = "hive rent set low wait takes a whole number of minutes from 0 to 60 with m, as in 3m.\n";
const IDLE_VALUES = "hive rent set low idle takes a whole number of minutes from 1 to 60 with m, as in 5m.\n";
const BURSTS = "hive rent set low burst takes a whole number from 2 to 32 or never, as in 4.\n";
const MOSTS = "hive rent set low most takes a whole number from 1 to 32, as in 10.\n";
/** Which spares each level takes, by its most. */
const SPARES = {
  low: "a whole number from 0 to 4 while its most is 5",
  moderate: "a whole number from 0 to 7 while its most is 8",
  aggressive: "a whole number from 0 to 8",
};
const SET = '{"moderate":{"wait":7}}\n';
const BOTH = '{"moderate":{"wait":7},"low":{"wait":4}}\n';
const EACH_IDLE = '{"low":{"idle":2},"moderate":{"idle":3},"aggressive":{"idle":4}}\n';
/** What the list has when nothing is set. */
const LISTED = "low          wait     10m\nlow          idle     1m\nlow          burst    never\nlow          most     5\nlow          spares   0\nlow          shards   auto\nmoderate     wait     5m\nmoderate     idle     1m\nmoderate     burst    5\nmoderate     most     8\nmoderate     spares   0\nmoderate     shards   auto\naggressive   wait     0m\naggressive   idle     1m\naggressive   burst    never\naggressive   most     32\naggressive   spares   1\naggressive   shards   auto\nmax          most     32\nmax          shards   auto\noff          shards   auto\n";
const RESET_LEVELS = "hive rent reset takes the levels low, moderate, aggressive, max and off, as in hive rent reset low wait.\n";
const RESET_FIGURES = "hive rent reset low takes the figures wait, idle, burst, most, spares and shards, as in hive rent reset low wait.\n";
/** A file with the time that a run waits at each level and some of the numbers of machines, and what the list has then. */
const MANY = '{"low":{"wait":3,"most":10},"moderate":{"wait":7},"aggressive":{"wait":60},"max":{"most":20}}';
const MANY_LISTED = "low          wait     3m      you set it, and the default is 10m\nlow          idle     1m\nlow          burst    never\nlow          most     10      you set it, and the default is 5\nlow          spares   0\nlow          shards   auto\nmoderate     wait     7m      you set it, and the default is 5m\nmoderate     idle     1m\nmoderate     burst    5\nmoderate     most     8\nmoderate     spares   0\nmoderate     shards   auto\naggressive   wait     60m     you set it, and the default is 0m\naggressive   idle     1m\naggressive   burst    never\naggressive   most     32\naggressive   spares   1\naggressive   shards   auto\nmax          most     20      you set it, and the default is 32\nmax          shards   auto\noff          shards   auto\n";
const OFF = "At off, the dispatcher rents no machines, and gives each one that is rented back once it has no run and no run waits for it.\n";
/** What the command says of each level when nothing is set there. */
const NOW = { low: LOW_BY_DEFAULT, moderate: MODERATE_NOW, aggressive: AGGRESSIVE_NOW, max: max("32 machines"), off: OFF };
const EVERY_LEVEL = Object.keys(NOW) as (keyof typeof NOW)[];
/** What it says of a level with those shards, from what it says of it at auto. */
const sharded = (said: string, shards: number | "auto" | "off") => said.replace(/\n/, `${shards === "auto" ? "" : shards === "off" ? " No run is split into shards." : ` A run goes as at most ${shards} shards.`}\n`);
const SHARD_VALUES = "a whole number from 2 to 32, auto or off";
const NO_SHARDS = `~/.hive/dispatcher/rent-shards has no shards that hive knows. Put ${SHARD_VALUES} on its last line, or remove it for auto at each level where none is set.\n`;
const SHARDS_UNREAD = "The shards can't be read from ~/.hive/dispatcher/rent-shards: EISDIR: illegal operation on a directory, read\n";
const EACH_SHARDS = '{"low":{"shards":2},"moderate":{"shards":3},"aggressive":{"shards":4},"max":{"shards":"auto"},"off":{"shards":"off"}}\n';
/** The file once the 8 of rent-shards was taken over at every level, with what else low then has, which is after its shards. */
const eightAt = (low = "") => `{"low":{"shards":8${low}},"moderate":{"shards":8},"aggressive":{"shards":8},"max":{"shards":8},"off":{"shards":8}}\n`;
const NO_IDLE = "~/.hive/dispatcher/rent-idle has no idle time that hive knows. Set one with hive rent idle <time>, as in hive rent idle 1m.\n";
const IDLE_UNREAD = "The idle time can't be read from ~/.hive/dispatcher/rent-idle: EISDIR: illegal operation on a directory, read\n";

/** Whether a dispatcher runs, or 500 for one that can't answer, or "older" for one of an older hive, or "before" for one of a hive that goes by the level and doesn't rent for each shard, or 404 for one of a hive so old that it can't say how its machines stand. */
type Dispatcher = boolean | 500 | 404 | "older" | "before";

/** The file of the figures, or null for none, or "a folder" in its place, whether a dispatcher runs, what is given after set or reset, how the command ends, what it says, on stdout when it ends with 0 and else on stderr, and the file then. The test's home folder is ~ in what it says. The level moderate holds. The row can end with what rent-idle has before and after, as the file of the figures, and with what rent-shards has in the same way. Without, neither is there. */
type Row = [what: string, file: string | null, dispatcher: Dispatcher, given: string[], status: number, says: string, then: string | null, idle?: [before: string, after: string | null], shards?: [before: string, after: string | null]];

/** The rows of a command that is refused with those arguments, called `what`, while the file can't be used, one for each way in which it can't. */
const unusable = (what: string, given: string[]): Row[] => [
  [`${what} is refused while the file isn't JSON`, "{", true, given, 1, `${FILE} can't be used, since it isn't JSON. Put it right, or remove it for hive's own figures.\n`, "{"],
  [`${what} is refused while the file has a figure that isn't allowed`, '{"low":{"wait":61}}', true, given, 1, `${FILE} can't be used, since it has 61 as wait at low, which takes a whole number of minutes from 0 to 60. Put it right, or remove it for hive's own figures.\n`, '{"low":{"wait":61}}'],
  [`${what} is refused while the file can't be read`, "a folder", true, given, 1, `The figures of the rent levels can't be read from ${FILE}: EISDIR: illegal operation on a directory, read\n`, "a folder"],
  ...([["", SET], [", also with an idle time set at each level", EACH_IDLE]] as const).map(([also, has]): Row => [`${what} is refused while rent-idle can't be understood${also}`, has, true, given, 1, NO_IDLE, has, ["61\n", "61\n"]]),
  [`${what} is refused while rent-idle can't be read`, null, true, given, 1, IDLE_UNREAD, null, ["a folder", "a folder"]],
  ...([["", SET], [", also with shards set at each level", EACH_SHARDS]] as const).map(([also, has]): Row => [`${what} is refused while rent-shards can't be understood${also}`, has, true, given, 1, NO_SHARDS, has, undefined, ["33\n", "33\n"]]),
  [`${what} is refused while rent-shards can't be read`, null, true, given, 1, SHARDS_UNREAD, null, undefined, ["a folder", "a folder"]],
  [`${what} is refused while neither rent-idle nor rent-shards can be understood, and says so of the first`, null, true, given, 1, NO_IDLE, null, ["61\n", "61\n"], ["33\n", "33\n"]],
];

/** What hive rent set does. */
const SAYS: Row[] = [
  ["alone lists every figure and marks none when none is set", null, true, [], 0, LISTED, null],
  ["alone marks the figure that is set, with the default beside it", '{"low":{"wait":3}}', true, [], 0, LISTED.replace("10m", "3m      you set it, and the default is 10m"), '{"low":{"wait":3}}'],
  ["alone marks each figure that is set", MANY, true, [], 0, MANY_LISTED, MANY],
  ["alone marks a burst that is set, as a number or never", '{"low":{"burst":4},"moderate":{"burst":"never"}}', true, [], 0, LISTED.replace("burst    never", "burst    4       you set it, and the default is never").replace("burst    5", "burst    never   you set it, and the default is 5"), '{"low":{"burst":4},"moderate":{"burst":"never"}}'],
  ["alone marks the spares that are set, with the default beside them", '{"low":{"spares":2},"aggressive":{"spares":8}}', true, [], 0, LISTED.replace("spares   0", "spares   2       you set it, and the default is 0").replace("spares   1", "spares   8       you set it, and the default is 1"), '{"low":{"spares":2},"aggressive":{"spares":8}}'],
  ["alone marks a figure that is set to its default", '{"low":{"wait":10}}', true, [], 0, LISTED.replace("10m", "10m     you set it, and the default is 10m"), '{"low":{"wait":10}}'],
  ["alone marks nothing of a level with nothing set", '{"low":{}}', true, [], 0, LISTED, '{"low":{}}'],
  ["alone lists the figures with no dispatcher, and says nothing of it", SET, false, [], 0, LISTED.replace("5m", "7m      you set it, and the default is 5m"), SET],
  ["alone marks the time of rent-idle at each level that has none of its own, and leaves both files", '{"low":{"idle":2}}', true, [], 0, LISTED.replace("low          idle     1m", "low          idle     2m      you set it, and the default is 1m").replaceAll("idle     1m\n", "idle     5m      you set it, and the default is 1m\n"), '{"low":{"idle":2}}', ["5\n", "5\n"]],
  ["alone marks the shards that are set, as a number, off or auto, also at off", '{"low":{"shards":4},"max":{"shards":"off"},"off":{"shards":"auto"}}', true, [], 0, LISTED.replace("low          shards   auto", "low          shards   4       you set it, and the default is auto").replace("max          shards   auto", "max          shards   off     you set it, and the default is auto").replace("off          shards   auto", "off          shards   auto    you set it, and the default is auto"), '{"low":{"shards":4},"max":{"shards":"off"},"off":{"shards":"auto"}}'],
  ["alone marks what rent-shards has at each level that has no shards of its own, and leaves both files", '{"low":{"shards":4}}', true, [], 0, LISTED.replace("low          shards   auto", "low          shards   4       you set it, and the default is auto").replaceAll("shards   auto\n", "shards   8       you set it, and the default is auto\n"), '{"low":{"shards":4}}', undefined, ["8\n", "8\n"]],
  ...["", "soon\n", "1\n", "08\n", "8\nsoon\n", "16 until 2099-12-22T10:32:00.000Z\n", "8 over\n", "8 over 0m\n", "8 over 61m\n", "8 over 10m more\n", "8 10m\n", "off over 10m\n"].map((has): Row => [`alone is refused while rent-shards has ${JSON.stringify(has)}`, null, true, [], 1, NO_SHARDS, null, undefined, [has, has]]),
  ...unusable("alone", []),
  ...EVERY_LEVEL.flatMap((level) => ([4, "auto", "off"] as const).map((shards): Row => [`${level} shards ${shards} sets that at ${level} alone`, null, true, [level, "shards", String(shards)], 0, sharded(NOW[level], shards), `{"${level}":{"shards":${JSON.stringify(shards)}}}\n`])),
  ...[2, 32].map((shards): Row => [`low shards ${shards} sets the ${shards === 2 ? "fewest" : "most"}, and keeps the time that is set there`, '{"low":{"wait":3}}', true, ["low", "shards", String(shards)], 0, sharded(low("has waited 3 minutes"), shards), `{"low":{"wait":3,"shards":${shards}}}\n`]),
  ["low spares 2 says the shards that are set there last", '{"low":{"shards":4}}', true, ["low", "spares", "2"], 0, sharded(withSpares(LOW_BY_DEFAULT, " and 2 spares"), 4), '{"low":{"shards":4,"spares":2}}\n'],
  ...["1", "33", "08", "2.5", "-8", "eight", "OFF", "AUTO", "never", ""].map((shards): Row => [`refuses the shards ${JSON.stringify(shards)}`, SET, true, ["low", "shards", shards], 1, `hive rent set low shards takes ${SHARD_VALUES}, as in 8.\n`, SET]),
  ["refuses the shards 1 at off in the same words", SET, true, ["off", "shards", "1"], 1, `hive rent set off shards takes ${SHARD_VALUES}, as in 8.\n`, SET],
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
  ["low wait 3m sets it with a dispatcher of an older hive, and says so", null, "older", ["low", "wait", "3m"], 0, `${runsAlone(low("has waited 3 minutes"))}The dispatcher is of an older hive, so it doesn't go by the level. Stop it, then start it again.\n`, '{"low":{"wait":3}}\n'],
  ["low spares 2 sets 2 spares at low alone", null, true, ["low", "spares", "2"], 0, withSpares(LOW_BY_DEFAULT, " and 2 spares"), '{"low":{"spares":2}}\n'],
  ["low spares 0 saves the default too", null, true, ["low", "spares", "0"], 0, LOW_BY_DEFAULT, '{"low":{"spares":0}}\n'],
  ["low spares 4 sets as many as its most of 5 allows", null, true, ["low", "spares", "4"], 0, withSpares(LOW_BY_DEFAULT, " and 4 spares"), '{"low":{"spares":4}}\n'],
  ["low spares 2 keeps the time that is set there", '{"low":{"wait":3}}', true, ["low", "spares", "2"], 0, withSpares(low("has waited 3 minutes"), " and 2 spares"), '{"low":{"wait":3,"spares":2}}\n'],
  ["moderate spares 1 sets a spare, which doesn't read as one of the runs that wait at once", null, true, ["moderate", "spares", "1"], 0, withSpares(MODERATE_NOW, ", and 1 spare"), '{"moderate":{"spares":1}}\n'],
  ["moderate spares 2 sets 2 spares at moderate", null, true, ["moderate", "spares", "2"], 0, withSpares(MODERATE_NOW, ", and 2 spares"), '{"moderate":{"spares":2}}\n'],
  ["aggressive spares 8 sets the most spares", null, true, ["aggressive", "spares", "8"], 0, AGGRESSIVE_WITH_8, '{"aggressive":{"spares":8}}\n'],
  ["refuses spares at max, which has none to set", SET, true, ["max", "spares", "2"], 1, AT_MAX, SET],
  ...[["wait", "3m"], ["spares", "2"], ["most", "10"]].map(([figure, value]): Row => [`refuses ${figure} at off, which has only shards to set`, SET, true, ["off", figure!, value!], 1, AT_OFF, SET]),
  ...([["low", "5"], ["moderate", "8"], ["aggressive", "9"], ...["-1", "1.5", "02", "2m", ""].map((value) => ["low", value])] as [keyof typeof SPARES, string][]).map(([level, value]): Row => [`refuses ${JSON.stringify(value)} spares at ${level}`, SET, true, [level, "spares", value], 1, `hive rent set ${level} spares takes ${SPARES[level]}, as in 2.\n`, SET]),
  ["low spares 5 sets more than the default most allows, under a most of 10", '{"low":{"most":10}}', true, ["low", "spares", "5"], 0, withSpares(low("has waited 10 minutes", 10), " and 5 spares"), '{"low":{"most":10,"spares":5}}\n'],
  ["refuses as many spares as a lower most that is set", '{"low":{"most":2}}', true, ["low", "spares", "2"], 1, "hive rent set low spares takes a whole number from 0 to 1 while its most is 2, as in 1.\n", '{"low":{"most":2}}'],
  ["low most 5 sets 1 more than the spares that are set", '{"low":{"spares":4,"most":10}}', true, ["low", "most", "5"], 0, withSpares(LOW_BY_DEFAULT, " and 4 spares"), '{"low":{"spares":4,"most":5}}\n'],
  ["refuses a most that is no more than the spares that are set", '{"low":{"spares":4}}', true, ["low", "most", "4"], 1, "hive rent set low most takes a whole number from 5 to 32 while the level has 4 spares, as in 10.\n", '{"low":{"spares":4}}'],
  ["aggressive most 1 sets 1 once no spare is set there", '{"aggressive":{"spares":0}}', true, ["aggressive", "most", "1"], 0, "At aggressive, the dispatcher rents a machine for each run or shard that waits, 1 at most, and gives each back after 1 minute with no run.\n", '{"aggressive":{"spares":0,"most":1}}\n'],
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
  ["max most 10 takes the time of rent-idle over for the three levels, though max has none", null, true, ["max", "most", "10"], 0, max("10 machines"), '{"low":{"idle":5},"moderate":{"idle":5},"aggressive":{"idle":5},"max":{"most":10}}\n', ["5\n", null]],
  ["low wait 3m takes what rent-shards has over for the five levels, and removes that file", null, true, ["low", "wait", "3m"], 0, sharded(low("has waited 3 minutes"), 8), eightAt(',"wait":3'), undefined, ["8\n", null]],
  ["low wait 3m leaves each level its own shards as it takes those of rent-shards over", EACH_SHARDS.replace('"moderate":{"shards":3},', ""), true, ["low", "wait", "3m"], 0, sharded(low("has waited 3 minutes"), 2), '{"low":{"shards":2,"wait":3},"aggressive":{"shards":4},"max":{"shards":"auto"},"off":{"shards":"off"},"moderate":{"shards":8}}\n', undefined, ["8\n", null]],
  ["low shards 4 leaves the other levels what rent-shards has", null, true, ["low", "shards", "4"], 0, sharded(LOW_BY_DEFAULT, 4), eightAt().replace("8", "4"), undefined, ["8\n", null]],
  ["off shards auto leaves the other levels what rent-shards has", null, true, ["off", "shards", "auto"], 0, OFF, eightAt().replace('"off":{"shards":8}', '"off":{"shards":"auto"}'), undefined, ["8\n", null]],
  ["low wait 3m takes over both what rent-idle and what rent-shards has", null, true, ["low", "wait", "3m"], 0, sharded(idling(low("has waited 3 minutes"), "5 minutes"), "off"), '{"low":{"idle":5,"shards":"off","wait":3},"moderate":{"idle":5,"shards":"off"},"aggressive":{"idle":5,"shards":"off"},"max":{"shards":"off"},"off":{"shards":"off"}}\n', ["5\n", null], ["off\n", null]],
  ["low wait 3m takes an auto of rent-shards over too", null, true, ["low", "wait", "3m"], 0, low("has waited 3 minutes"), eightAt(',"wait":3').replaceAll("8", '"auto"'), undefined, ["auto\n", null]],
  ...["8 over 10m\n", "16 until 2099-12-22T10:32:00.000Z\n8\n", "16 over 2m until 2099-12-22T10:32:00.000Z\n8 over 60m\n", "soon\n8\n"].map((has): Row => [`low wait 3m takes only the 8 over when rent-shards has ${JSON.stringify(has)}`, null, true, ["low", "wait", "3m"], 0, sharded(low("has waited 3 minutes"), 8), eightAt(',"wait":3'), undefined, [has, null]]),
  ...unusable("low wait 3m", ["low", "wait", "3m"]).slice(3),
  ["low most 10 sets 10 at low alone", null, true, ["low", "most", "10"], 0, low("has waited 10 minutes", 10), '{"low":{"most":10}}\n'],
  ["moderate most 10 sets 10 at moderate", null, true, ["moderate", "most", "10"], 0, MODERATE.replace("3 minutes", "5 minutes").replace("8 at most", "10 at most"), '{"moderate":{"most":10}}\n'],
  ["aggressive most 10 sets 10 at aggressive", null, true, ["aggressive", "most", "10"], 0, aggressive(10), '{"aggressive":{"most":10}}\n'],
  ["max most 10 sets 10 at max", null, true, ["max", "most", "10"], 0, max("10 machines"), '{"max":{"most":10}}\n'],
  ["low most 1 sets the least", null, true, ["low", "most", "1"], 0, low("has waited 10 minutes", 1), '{"low":{"most":1}}\n'],
  ["low most 32 sets the most that hive rents", null, true, ["low", "most", "32"], 0, low("has waited 10 minutes", 32), '{"low":{"most":32}}\n'],
  ["max most 1 says 1 machine", null, true, ["max", "most", "1"], 0, max("1 machine"), '{"max":{"most":1}}\n'],
  ["aggressive most 2 sets the least that is above its spare", null, true, ["aggressive", "most", "2"], 0, aggressive(2), '{"aggressive":{"most":2}}\n'],
  ["low most 10 keeps the time that is set there", '{"low":{"wait":3}}', true, ["low", "most", "10"], 0, low("has waited 3 minutes", 10), '{"low":{"wait":3,"most":10}}\n'],
  ...["fast", "constructor", ""].map((level): Row => [`refuses the level ${JSON.stringify(level)}`, SET, true, [level, "wait", "3m"], 1, LEVELS, SET]),
  ...["holds", "constructor", ""].map((figure): Row => [`refuses the figure ${JSON.stringify(figure)}`, SET, true, ["low", figure, "3m"], 1, FIGURES, SET]),
  ["refuses a time at max", SET, true, ["max", "wait", "3m"], 1, AT_MAX, SET],
  ["refuses an idle time at max", SET, true, ["max", "idle", "5m"], 1, AT_MAX, SET],
  ["refuses a burst at max", SET, true, ["max", "burst", "4"], 1, AT_MAX, SET],
  ...["61m", "3", "2h", "1.5m", "03m", "-1m", "m", "never", ""].map((time): Row => [`refuses the time ${JSON.stringify(time)}`, SET, true, ["low", "wait", time], 1, VALUES, SET]),
  ...["0m", "61m", "5", "never", ""].map((time): Row => [`refuses the idle time ${JSON.stringify(time)}`, SET, true, ["low", "idle", time], 1, IDLE_VALUES, SET, ["5\n", "5\n"]]),
  ...["1", "33", "04", "4m", "1.5", "Never", ""].map((many): Row => [`refuses the burst ${JSON.stringify(many)}`, SET, true, ["low", "burst", many], 1, BURSTS, SET]),
  ...["0","33", "-1", "1.5", "10m", "010", "never", ""].map((most): Row => [`refuses ${JSON.stringify(most)} machines at most`, SET, true, ["low", "most", most], 1, MOSTS, SET]),
  ...["1", "0", "33", "10m"].map((most): Row => [`refuses ${JSON.stringify(most)} machines at most at aggressive, which has 1 spare`, SET, true, ["aggressive", "most", most], 1, "hive rent set aggressive most takes a whole number from 2 to 32 while the level has 1 spare, as in 10.\n", SET]),
  ...[["low"], ["low", "wait"], ["low", "wait", "3m", "now"]].map((given): Row => [`prints the usage for ${given.length} arguments`, SET, true, given, 2, `${USAGE}\n`, SET]),
  ...([
    ["{", "it isn't JSON"],
    ["", "it isn't JSON"],
    ["[]", 'it isn\'t an object of levels, as in {"low":{"wait":3}}'],
    ["null", 'it isn\'t an object of levels, as in {"low":{"wait":3}}'],
    ['{"low":3}', 'low in it isn\'t an object of figures, as in {"wait":3}'],
    ['{"low":[]}', 'low in it isn\'t an object of figures, as in {"wait":3}'],
    ['{"max":3}', 'max in it isn\'t an object of figures, as in {"most":10}'],
    ['{"off":[]}', 'off in it isn\'t an object of figures, as in {"shards":8}'],
    ['{"fast":{"wait":3}}', "it has fast, and only low, moderate, aggressive, max and off have figures that can be set"],
    ['{"constructor":{}}', "it has constructor, and only low, moderate, aggressive, max and off have figures that can be set"],
    ['{"max":{"wait":3}}', "it has wait at max, where only most and shards can be set"],
    ['{"max":{"spares":1}}', "it has spares at max, where only most and shards can be set"],
    ['{"off":{"most":1}}', "it has most at off, where only shards can be set"],
    ['{"low":{"wait":3,"holds":9}}', "it has holds at low, where only wait, idle, burst, most, spares and shards can be set"],
    ['{"low":{"constructor":3}}', "it has constructor at low, where only wait, idle, burst, most, spares and shards can be set"],
    ...["1", "33", "2.5", '"8"', '"never"', "null"].map((value) => [`{"off":{"shards":${value}}}`, `it has ${value} as shards at off, which takes ${SHARD_VALUES}`]),
    ['{"low":{"spares":5}}', `it has 5 as spares at low, which takes ${SPARES.low}`],
    ['{"aggressive":{"spares":9}}', `it has 9 as spares at aggressive, which takes ${SPARES.aggressive}`],
    ['{"low":{"spares":"2"}}', `it has "2" as spares at low, which takes ${SPARES.low}`],
    ['{"low":{"most":3,"spares":4}}', "it has 4 as spares at low, which takes a whole number from 0 to 2 while its most is 3"],
    ['{"low":{"spares":4,"most":40}}', "it has 40 as most at low, which takes a whole number from 5 to 32 while the level has 4 spares"],
    ...["61", "-1", "1.5", '"3"', '"never"', "null"].map((value) => [`{"moderate":{"wait":${value}}}`, `it has ${value} as wait at moderate, which takes a whole number of minutes from 0 to 60`]),
    ...["0", "61", '"never"'].map((value) => [`{"low":{"idle":${value}}}`, `it has ${value} as idle at low, which takes a whole number of minutes from 1 to 60`]),
    ...["1", "33", "2.5", '"4"', "null"].map((value) => [`{"moderate":{"burst":${value}}}`, `it has ${value} as burst at moderate, which takes a whole number from 2 to 32 or never`]),
    ...["33", "0", "1.5", '"10"', '"never"'].map((value) => [`{"low":{"most":${value}}}`, `it has ${value} as most at low, which takes a whole number from 1 to 32`]),
    ...["1", "33"].map((value) => [`{"aggressive":{"most":${value}}}`, `it has ${value} as most at aggressive, which takes a whole number from 2 to 32 while the level has 1 spare`]),
    ['{"low":{"wait":"\\u001b[31m"}}', 'it has "\\u001b[31m" as wait at low, which takes a whole number of minutes from 0 to 60'],
    ['{"\\u001b[31m":{}}', "it has ␛[31m, and only low, moderate, aggressive, max and off have figures that can be set"],
  ] as [string, string][]).map(([file, why]): Row => [`low wait 3m is refused while the file has ${JSON.stringify(file)}`, file, true, ["low", "wait", "3m"], 1, `${FILE} can't be used, since ${why}. Put it right, or remove it for hive's own figures.\n`, file]),
  ["low wait 3m is refused while the file can't be read", "a folder", true, ["low", "wait", "3m"], 1, `The figures of the rent levels can't be read from ${FILE}: EISDIR: illegal operation on a directory, read\n`, "a folder"],
  ...([
    ["an older hive, which doesn't rent for each", "before", ""],
    ["a hive so old that it can't say how its machines stand", 404, "The dispatcher is of an older hive, so it can't say which machines run the tests. Stop it, then start it again.\n"],
  ] as [string, Dispatcher, string][]).map(([hive, dispatcher, note]): Row => [`low wait 3m names no shards with a dispatcher of ${hive}`, null, dispatcher, ["low", "wait", "3m"], 0, runsAlone(low("has waited 3 minutes")) + note, '{"low":{"wait":3}}\n']),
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
  ["low spares puts them back, and keeps the time that is set there", '{"low":{"wait":3,"spares":2}}', true, ["low", "spares"], 0, low("has waited 3 minutes"), '{"low":{"wait":3}}\n'],
  ["low wait puts it back, and keeps the spares that are set there", '{"low":{"wait":3,"spares":2}}', true, ["low", "wait"], 0, withSpares(LOW_BY_DEFAULT, " and 2 spares"), '{"low":{"spares":2}}\n'],
  ["low puts the time and the spares back", '{"low":{"wait":3,"spares":2},"moderate":{"wait":7}}', true, ["low"], 0, LOW_BY_DEFAULT, SET],
  ["aggressive spares puts them back to 1", '{"aggressive":{"wait":3,"spares":0}}', true, ["aggressive", "spares"], 0, AGGRESSIVE, '{"aggressive":{"wait":3}}\n'],
  ["low wait puts it back with no dispatcher, and says so", BOTH, false, ["low", "wait"], 0, `${low("has waited 10 minutes")}No dispatcher is running, so this counts once one runs.\n`, SET],
  ["low most puts it back, and keeps the time that is set there", '{"low":{"wait":3,"most":10}}', true, ["low", "most"], 0, low("has waited 3 minutes"), '{"low":{"wait":3}}\n'],
  ...EVERY_LEVEL.flatMap((level) => [[level, "shards"], [level]].map((given): Row => [`${given.join(" ")} puts the shards back to auto`, `{"${level}":{"shards":4}}`, true, given, 0, NOW[level], "{}\n"])),
  ["low shards puts them back, and keeps the time that is set there", '{"low":{"wait":3,"shards":"off"}}', true, ["low", "shards"], 0, low("has waited 3 minutes"), '{"low":{"wait":3}}\n'],
  ["low shards leaves the other levels what rent-shards has, and removes that file", null, true, ["low", "shards"], 0, LOW_BY_DEFAULT, eightAt().replace('"low":{"shards":8},', ""), undefined, ["8\n", null]],
  ["low wait leaves rent-shards as it is when no wait is set there", null, true, ["low", "wait"], 0, sharded(LOW_BY_DEFAULT, 8), null, undefined, ["8\n", "8\n"]],
  ["low puts all six of low's figures back", '{"moderate":{"wait":7},"low":{"wait":3,"idle":5,"burst":4,"most":10,"spares":8,"shards":4}}', true, ["low"], 0, low("has waited 10 minutes"), SET],
  ["max most puts it back at max", '{"low":{"most":10},"max":{"most":20}}', true, ["max", "most"], 0, max("32 machines"), '{"low":{"most":10}}\n'],
  ["refuses to put back a most that would be no more than the spares that are set", '{"low":{"most":10,"spares":8}}', true, ["low", "most"], 1, `${FILE} can't be saved so, since it has 8 as spares at low, which takes a whole number from 0 to 4 while its most is 5. Nothing was changed.\n`, '{"low":{"most":10,"spares":8}}'],
  ["refuses to put back a spare that the most that is set has no room for", '{"aggressive":{"spares":0,"most":1}}', true, ["aggressive", "spares"], 1, `${FILE} can't be saved so, since it has 1 as most at aggressive, which takes a whole number from 2 to 32 while the level has 1 spare. Nothing was changed.\n`, '{"aggressive":{"spares":0,"most":1}}'],
  ["refuses the time at off", SET, true, ["off", "wait"], 1, "hive rent reset off takes the figure shards, as in hive rent reset off shards.\n", SET],
  ...["fast", "constructor", ""].flatMap((level) => [[level, "wait"], [level]].map((given): Row => [`refuses the level ${JSON.stringify(level)}${given.length === 1 ? " alone" : ""}`, SET, true, given, 1, RESET_LEVELS, SET])),
  ...["holds", "constructor", ""].map((figure): Row => [`refuses the figure ${JSON.stringify(figure)}`, BOTH, true, ["low", figure], 1, RESET_FIGURES, BOTH]),
  ["refuses the time at max", SET, true, ["max", "wait"], 1, "hive rent reset max takes the figures most and shards, as in hive rent reset max most.\n", SET],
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

for (const [command, [what, file, dispatcher, given, status, says, then, idle, shards]] of [...SAYS.map((row) => ["set", row] as const), ...RESETS.map((row) => ["reset", row] as const)]) {
  test(`hive rent ${command} ${what}`, async (t) => {
    if (dispatcher === false) ownHome(t, "exit 0");
    else await fakeDispatcher(t, (to) => to.writeHead(typeof dispatcher === "number" ? dispatcher : 200).end(JSON.stringify({ workers: [], waiting: [], ...(dispatcher === "older" ? {} : { renting: { rented: 0, why: null } }), ...(dispatcher === true ? { rentsEachShard: true } : {}) })));
    const [at, idleAt, shardsAt, level] = [dispatcherFile("rent-figures.json"), dispatcherFile("rent-idle"), dispatcherFile("rent-shards"), dispatcherFile("rent-level")];
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(level, "moderate\n");
    const [[idleBefore, idleAfter], [shardsBefore, shardsAfter]] = [idle ?? [null, null], shards ?? [null, null]];
    for (const [one, before] of [[at, file], [idleAt, idleBefore], [shardsAt, shardsBefore]] as const) {
      if (before === "a folder") mkdirSync(one);
      else if (before !== null) writeFileSync(one, before);
    }
    assert.deepEqual(await rent(command, given), status === 0 ? { status, stdout: says, stderr: "" } : { status, stdout: "", stderr: says });
    const has = (one: string) => (!existsSync(one) ? null : statSync(one).isDirectory() ? "a folder" : readFileSync(one, "utf8"));
    assert.deepEqual([has(at), has(idleAt), has(shardsAt)], [then, idleAfter, shardsAfter]);
    assert.equal(readFileSync(level, "utf8"), "moderate\n", "the level stays");
  });
}

for (const [command, ...given] of [["set", "low", "wait", "3m"], ["reset", "moderate", "wait"]] as const) {
  test(`hive rent ${command} says so when the file can't be saved, and it stays as it was, with rent-idle and rent-shards`, async (t) => {
    ownHome(t, "exit 0");
    const [at, idleAt, shardsAt] = [dispatcherFile("rent-figures.json"), dispatcherFile("rent-idle"), dispatcherFile("rent-shards")];
    mkdirSync(`${at}.new`, { recursive: true }); // Where it is written before it takes the file's place.
    writeFileSync(at, SET);
    writeFileSync(idleAt, "5\n");
    writeFileSync(shardsAt, "8\n");
    const says = `The figures of the rent levels can't be saved to ${FILE}: EISDIR: illegal operation on a directory, open '${FILE}.new'\n`;
    assert.deepEqual(await rent(command, given), { status: 1, stdout: "", stderr: says });
    assert.deepEqual([at, idleAt, shardsAt].map((one) => readFileSync(one, "utf8")), [SET, "5\n", "8\n"]);
  });
}

test("the usage has hive rent set <level> shards, with each value that it takes", async () => {
  assert.match(USAGE, /\n {2}hive rent set <level> shards <n>\n {30}\S.*\boff included\b[^]*?from 2 to 32\b[^]*?\bor auto\b[^]*?\bor off\b[^]*?By default, it is auto at each\n/);
});
