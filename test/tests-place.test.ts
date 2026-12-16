import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { takeMachine } from "../src/line.ts";
import { NONE_RUNS, hiveTest, repoWithFile, startTest, uses } from "./dispatching.ts";
import { setEnv, until } from "./fake-claude.ts";
import { freeHere, onRun, otherMachine, otherMachines } from "./fake-machines.ts";
import "./leftovers.ts";

/** Has a run from another computer going on the machine with that home folder, until the function it gives back is called. */
function runFromElsewhere(home: string): () => void {
  const ahead = path.join(home, "hive-tests/1000000000-1");
  mkdirSync(ahead, { recursive: true });
  spawnSync("sh", ["-c", `echo "$0 $(LC_ALL=C TZ=UTC ps -o lstart= -p "$0")" > holder`, String(process.pid)], { cwd: ahead });
  return () => rmSync(ahead, { recursive: true });
}

test("a machine with no run going runs its own tests, of the areas it is given, and asks no other", (t) => {
  const home = otherMachine(t, "exit 0", 'touch "$HOME/asked"');
  freeHere();
  assert.deepEqual(hiveTest(repoWithFile(t).checkout, "tests", "step"), { status: 4, stdout: "test tests step on here\n", stderr: `${NONE_RUNS}Running the tests here.\n` });
  assert.deepEqual(readdirSync(home), []);
});

test("when this machine and another are free at the same moment, the tests run here", async (t) => {
  otherMachine(t, "exit 0");
  const freeMini = takeMachine("mini", "/code/api")!;
  const { doing, ended } = startTest(t);
  await until("it waits", () => doing() === "waiting to run the tests, next in line");
  freeMini();
  freeHere();
  assert.equal(await ended, 4);
});

test("a machine with a run from another computer gets none", async (t) => {
  const home = otherMachine(t, "exit 0");
  runFromElsewhere(home);
  const { said, doing, ended } = startTest(t);
  await until("it waits", () => doing() === "waiting to run the tests, next in line");
  await setTimeout(1500);
  assert.equal(said(), NONE_RUNS);
  freeHere();
  assert.equal(await ended, 4);
});

test("a run that comes to the other machine just after one from another computer waits there, and one that was cut off there is cleared away", async (t) => {
  // It says that it is free, as it did just before.
  const home = otherMachine(t, "exit 0", `case "$3" in *"'check'") echo "hive has 0 runs, with a load of 1 1"; exit;; esac`);
  const end = runFromElsewhere(home);
  const cutOff = path.join(home, "hive-tests/1000000000-0");
  mkdirSync(cutOff);
  writeFileSync(path.join(cutOff, "holder"), "1 at some other time\n");
  const { said, ended } = startTest(t);
  await until("it waits there", () => said() === `${NONE_RUNS}Running the tests on mini.\nmini: waiting for the test runs ahead of this one: 1\n`);
  assert.ok(!existsSync(cutOff));
  end();
  assert.equal(await ended, 0);
  assert.match(said(), /test on mini\n$/);
});

test("with several other machines free, the tests run on the least busy for the processors it has, and only there", async (t) => {
  const homes = otherMachines(t, ["mini", "studio", "pro"], "exit 0");
  for (const [name, load] of Object.entries({ mini: "3.10", studio: "0.20", pro: "12.00" })) writeFileSync(path.join(homes[name]!, "load"), load);
  const { said, ended } = startTest(t);
  assert.equal(await ended, 0);
  assert.equal(said(), `${NONE_RUNS}Running the tests on studio.\ntest on studio\n`);
  assert.deepEqual(Object.values(homes).map((home) => existsSync(path.join(home, "hive-tests"))), [false, true, false]);
});

/** Each row is whose run it is, what hive test is given for that, and whether it shows what a machine printed that was lost. */
const LOSES: [whose: string, forAgent: string | undefined, shows: boolean][] = [
  ["by hand", undefined, true],
  ["of an agent's", "yes", false],
];

for (const [whose, forAgent, shows] of LOSES) {
  test(`when a machine can't run the tests, or loses the connection partway, another one does, with the same areas, in a run ${whose}`, async (t) => {
    const lost = `case "$machine" in off) exit 255;; lost) ${onRun('read -r size; echo "half the tests"; echo "why it was lost" >&2; sleep 1; exit 255')};; esac`;
    const homes = otherMachines(t, ["off", "lost", "mini"], "exit 0", lost);
    writeFileSync(path.join(homes.lost!, "load"), "0.10");
    setEnv(t, "HIVE_FOR_AGENT", forAgent);
    const { said, ended } = startTest(t, undefined, "tests", "step");
    assert.equal(await ended, 0);
    for (const text of ["half the tests\n", "why it was lost\n"]) assert.equal(said().includes(text), shows, said());
    assert.match(said(), /The tests didn't run to their end on lost\.\n/);
    assert.match(said(), /test tests step on mini\n$/);
    assert.doesNotMatch(said(), /on here/);
    const [use, ...more] = uses();
    assert.deepEqual([use!.on, more], ["mini", []]);
    assert.ok(use!.waited! >= 1, `it waited ${use!.waited} seconds, with those on the machine that was lost`);
  });
}
