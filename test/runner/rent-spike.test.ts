// Starts hive: rent spike
// What hive rent spike says and how it ends, and that it asks the dispatcher for a
// spike only when it says so. rent-spike-rents.test.ts has what the dispatcher
// does then, and rent-level-gives-back.test.ts how the machines are given back.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { USAGE } from "../../src/cli/usage.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { CLI, LIMIT, ownHome, test } from "../dispatching.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";

/** What the command says at that level, with the idle time, with the spares that the level has, such as `1 spare`, or none, and with how many machines it rents up to. */
const asked = (level: string, after = "1 minute", spares?: string, machines = "32 machines") => `Asked the dispatcher to rent up to ${machines}. The level stays ${level}, which gives each back after ${after} with no run${spares === undefined ? "" : `, but for ${spares} while a run waits or a rented machine has one`}.\n`;
const OFF = "The level is off, which gives each machine back as soon as it has no run, so a spike would rent for nothing. Set another level with hive rent level, then spike again.\n";
const NO_DISPATCHER = "No dispatcher is running, so nothing was rented. Start it, then spike again.\n";
const NO_FIGURES = "~/.hive/dispatcher/rent-figures.json can't be used, since it has 61 as wait at low, which takes a whole number of minutes from 0 to 60. Put it right, or remove it for hive's own figures.\n";
const FAR = "2099-12-22T10:32:00.000Z";

/** Each row is the file of the level, or null for none, or "a folder" in its place, whether a dispatcher runs, or 500 for one that can't answer, or "older" for one of an older hive, what is given after spike, and what the command says: on stdout when it asks for a spike, and else on stderr. The test's home folder is ~ in what it says. With "a folder" after that, one is in place of the spike's file. The row can go on with the file of the idle time, and end with that of the figures that are set, or "a folder" in the place of either. */
const SAYS: [what: string, file: string | null, dispatcher: boolean | 500 | "older", given: string[], asks: boolean, says: string, spiked?: "a folder", idle?: string, figures?: string][] = [
  ["asks at low", "low\n", true, [], true, asked("low")],
  ["asks at moderate", "moderate\n", true, [], true, asked("moderate")],
  ["asks at aggressive, and says that its spare stays for longer", "aggressive\n", true, [], true, asked("aggressive", "1 minute", "1 spare")],
  ["asks at low, and says that the spares that are set there stay for longer", "low\n", true, [], true, asked("low", "1 minute", "4 spares"), undefined, undefined, '{"low":{"spares":4}}'],
  ["asks at a level that was set for a while over off", `low ${FAR}\noff\n`, true, [], true, asked("low")],
  ["asks and says the time of rent-idle", "low\n", true, [], true, asked("low", "5 minutes"), undefined, "5\n"],
  ["asks and says the idle time that is set at low alone, whatever rent-idle has", "low\n", true, [], true, asked("low", "5 minutes"), undefined, "61\n", '{"low":{"idle":5}}'],
  ["asks and says 1 minute at moderate when 5 are set at low alone", "moderate\n", true, [], true, asked("moderate"), undefined, undefined, '{"low":{"idle":5}}'],
  ["asks and says why the idle time can't be told when its file can't be understood", "low\n", true, [], true, `${asked("low", "the idle time")}~/.hive/dispatcher/rent-idle has no idle time that hive knows. Set one with hive rent idle <time>, as in hive rent idle 1m.\n`, undefined, "61\n"],
  ["asks and says why the idle time can't be told when its file can't be read", "low\n", true, [], true, `${asked("low", "the idle time")}The idle time can't be read from ~/.hive/dispatcher/rent-idle: EISDIR: illegal operation on a directory, read\n`, undefined, "a folder"],
  ["is refused with no dispatcher", "low\n", false, [], false, NO_DISPATCHER],
  ["is refused with a dispatcher that can't answer", "low\n", 500, [], false, "The dispatcher didn't say how its machines stand. It answered with 500.\n"],
  ["is refused with a dispatcher of an older hive", "low\n", "older", [], false, "The dispatcher is of an older hive, so it can't rent a spike, and nothing was rented. Stop it, then start it again.\n"],
  ["is refused when the spike can't be saved", "low\n", true, [], false, "The spike can't be saved to ~/.hive/dispatcher/rent-spike: EISDIR: illegal operation on a directory, rename '~/.hive/dispatcher/rent-spike.new' -> '~/.hive/dispatcher/rent-spike'\n", "a folder"],
  ["is refused at off", "off\n", true, [], false, OFF],
  ["is refused when no level was set", null, true, [], false, OFF],
  ["is refused at max", `max ${FAR}\nlow\n`, true, [], false, "The level is max, which holds 32 machines already.\n"],
  ...([
    [10, "10 machines"],
    [1, "1 machine"],
  ] as const).flatMap(([most, machines]): typeof SAYS => {
    const figures = `{"low":{"most":9},"max":{"most":${most}}}`;
    return [
      [`asks for up to ${machines} when that is set for max`, "low\n", true, [], true, asked("low", "1 minute", undefined, machines), undefined, undefined, figures],
      [`is refused at max, which holds ${machines} when that is set`, `max ${FAR}\nlow\n`, true, [], false, `The level is max, which holds ${machines} already.\n`, undefined, undefined, figures],
    ];
  }),
  ["is refused when the file has no level","fast\n", true, [], false, "~/.hive/dispatcher/rent-level has no level that hive knows. The levels are low, moderate, aggressive, max and off. Set one with hive rent level <level>.\n"],
  ["is refused when the level can't be read", "a folder", true, [], false, "The level at which the dispatcher rents can't be read from ~/.hive/dispatcher/rent-level: EISDIR: illegal operation on a directory, read\n"],
  ["is refused when the figures can't be read", "low\n", true, [], false, "The figures of the rent levels can't be read from ~/.hive/dispatcher/rent-figures.json: EISDIR: illegal operation on a directory, read\n", undefined, undefined, "a folder"],
  ...([
    ["", "low\n", true],
    [", also at off", "off\n", true],
    [", also with no dispatcher", "low\n", false],
  ] as const).map(([also, level, runs]): (typeof SAYS)[number] => [`is refused when a figure isn't allowed${also}`, level, runs, [], false, NO_FIGURES, undefined, undefined, '{"low":{"wait":61}}']),
  ["prints the usage with an argument","low\n", true, ["now"], false, `${USAGE}\n`],
  ["prints the usage with an empty argument", "low\n", true, [""], false, `${USAGE}\n`],
];

for (const [what, file, dispatcher, given, asks, says, spiked, idle, figures] of SAYS) {
  test(`hive rent spike ${what}`, async (t) => {
    if (dispatcher === false) ownHome(t, "exit 0");
    else await fakeDispatcher(t, (to) => to.writeHead(dispatcher === 500 ? 500 : 200).end(JSON.stringify({ workers: [], waiting: [], ...(dispatcher === "older" ? {} : { renting: { rented: 0, why: null } }) })));
    const [level, spike] = [dispatcherFile("rent-level"), dispatcherFile("rent-spike")];
    mkdirSync(path.dirname(level), { recursive: true });
    if (file === "a folder") mkdirSync(level);
    else if (file !== null) writeFileSync(level, file);
    if (spiked !== undefined) mkdirSync(spike);
    if (idle === "a folder") mkdirSync(dispatcherFile("rent-idle"));
    else if (idle !== undefined) writeFileSync(dispatcherFile("rent-idle"), idle);
    if (figures === "a folder") mkdirSync(dispatcherFile("rent-figures.json"));
    else if (figures !== undefined) writeFileSync(dispatcherFile("rent-figures.json"), figures);
    const before = Date.now();
    const ended = await new Promise((resolve) => {
      execFile(process.execPath, [CLI, "rent", "spike", ...given], { timeout: LIMIT, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
        const [out, err] = [stdout, stderr].map((text) => text.replaceAll(process.env.HOME!, "~"));
        resolve({ status: error === null ? 0 : error.code, stdout: out, stderr: err });
      });
    });
    assert.deepEqual(ended, asks ? { status: 0, stdout: says, stderr: "" } : { status: 1, stdout: "", stderr: says });
    if (file !== "a folder") assert.equal(existsSync(level) ? readFileSync(level, "utf8") : null, file, "the level stays");
    if (spiked === undefined) assert.equal(existsSync(spike), asks);
    if (!asks) return;
    const at = Date.parse(readFileSync(spike, "utf8").trim());
    assert.ok(at >= before && at <= Date.now(), "it says when the spike was asked for");
  });
}
