// Starts hive: dispatcher, test
// What the tests of a run left that the worker can't stop goes on, and hive test
// says so with the cause. Each test waits until the worker gives up, so these are in
// a file of their own.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { dispatcherIn, isGoing, ownHome, startTest, startedBy } from "../dispatching.ts";
import { remember } from "../leftovers.ts";
import { CANT_BE_STOPPED, GOES_ON, KEEPER, NEXT, SPARES, STARTS_MORE, STARTS_NEXT, leaves, putInBash } from "./dispatcher-left-shared.ts";
import { butTurns, test } from "./dispatcher-shared.ts";

/** Notes its id in the file "keeper", and goes on after a TERM. Two seconds after there is a file "killed", it starts a process that only goes on, in a session of its own, and adds its id there. Until it has done that, there is a file "starting". */
const STARTS_ONE = `const { spawn } = require("node:child_process");
const { appendFileSync, existsSync, rmSync, writeFileSync } = require("node:fs");
process.chdir(process.env.HOME);
process.on("SIGTERM", () => {});
writeFileSync("starting", "");
appendFileSync("keeper", process.pid + "\\n");
${GOES_ON};
const waits = setInterval(() => {
  if (!existsSync("killed")) return;
  clearInterval(waits);
  setTimeout(() => {
    const second = spawn(process.execPath, ["-e", "${GOES_ON}"], { detached: true, stdio: "ignore" });
    appendFileSync("keeper", second.pid + "\\n");
    rmSync("starting");
  }, 2000);
}, 10);
`;

/** A kill for the worker's bash that has NEXT start another of itself just before each KILL of its own, so after the look that the KILL goes by. */
const OUTRUNS = `kill() {
  local id tries IFS=" "
  if [ "$1" = -KILL ] && [ -s "$HOME/keeper" ] && [[ " $* " = *" $(cat "$HOME/keeper") "* ]]; then
    ${STARTS_NEXT}
  fi
  builtin kill "$@"
}
`;

/** Each row is which process that the tests left goes on, its script, which notes the id in the file "keeper", with those of others that go on, a kill for the worker's bash, and what hive test then says. ID stands there for each of the ids in that file, and N for one or more that aren't. */
const CANT_STOP: [which: string, script: string, kill: string, says: string][] = [
  ["that can't be stopped, such as one of another user,", `require("node:fs").writeFileSync(process.env.HOME + "/keeper", String(process.pid)); ${GOES_ON}`, SPARES, `${CANT_BE_STOPPED} ID\n`],
  ["that can't be stopped, with another that it starts 2 seconds after its KILL and that can't be either,", STARTS_ONE, SPARES, `${CANT_BE_STOPPED} ID ID\n`],
  ["that can't be stopped, and starts another in place of each that is,", KEEPER, SPARES, `${CANT_BE_STOPPED} ID\n${STARTS_MORE}, last seen as process N\n`],
  ["that starts another each time before it is stopped", NEXT, OUTRUNS, `${STARTS_MORE}, last seen as process N\n`],
];

for (const [which, script, kill, says] of CANT_STOP) {
  test(`a process that the tests left ${which} goes on, and hive test says so with the cause`, async (t) => {
    const home = ownHome(t, `${leaves("keeper.cjs")}; until [ -s "$HOME/keeper" ]; do sleep 0.05; done; exit 3`);
    writeFileSync(path.join(home, "keeper.cjs"), script);
    putInBash(t, home, kill);
    await dispatcherIn(home);
    const { said, ended } = startTest(t);
    assert.equal(await ended, 3, said());
    const keepers = startedBy(home, "keeper").split("\n");
    for (const keeper of keepers) assert.match(keeper, /^\d+$/);
    remember(...keepers.map(Number));
    assert.ok(keepers.every(isGoing));
    const named: string[] = [];
    const without = butTurns(said())
      .replace(/\b\d+\b/g, (id) => (keepers.includes(id) ? (named.push(id), "ID") : "N"))
      .replace(/N( N)+/g, "N"); // On a busy machine, the one before may still be ending.
    assert.equal(without, says, said());
    if (says.includes("ID")) assert.deepEqual(named.sort(), keepers.sort());
  });
}
