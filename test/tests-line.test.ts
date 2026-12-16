import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { macs } from "../herdr/mods/hive/macs.ts";
import { lineOf } from "../herdr/mods/hive/tests.ts";
import { startTest, uses } from "./dispatching.ts";
import type { Started } from "./dispatching.ts";
import { commands, until } from "./fake-claude.ts";
import { freeHere, otherMachine, otherMachines } from "./fake-machines.ts";
import { remember } from "./leftovers.ts";

/** Each row is how a run here ends, after which the next one gets its turn. */
const TURNS: [how: string, finish: (tests: ChildProcess, folder: string) => void][] = [
  ["ends", (_, folder) => rmSync(path.join(folder, "wait"))],
  ["is stopped", (tests) => tests.kill("SIGTERM")],
  ["is killed", (tests) => tests.kill("SIGKILL")],
];

for (const [how, finish] of TURNS) {
  test(`runs here go one at a time, and the next one starts once the first ${how}`, async (t) => {
    otherMachine(t, "exit 0", "exit 255");
    freeHere();
    const folder = commands(t, { just: 'here=$(dirname "$0"); echo began >> "$here/began"; while [ -e "$here/wait" ]; do sleep 0.05; done', wait: "" });
    const began = () => (existsSync(path.join(folder, "began")) ? readFileSync(path.join(folder, "began"), "utf8").split("\n").length - 1 : 0);
    const first = startTest(t);
    await until("the first runs", () => began() === 1);
    const second = startTest(t);
    await until("the second waits", () => second.doing() === "waiting to run the tests, next in line");
    await setTimeout(1500); // It has looked again.
    assert.equal(began(), 1);
    const ended = once(first.process, "exit"); // When hive is killed, its tests go on, with its output still open.
    remember();
    finish(first.process, folder);
    await ended;
    await until("the second runs", () => began() === 2);
    rmSync(path.join(folder, "wait"), { force: true });
    assert.equal(await second.ended, 0);
    const { waited } = uses().at(-1)!;
    assert.ok(waited! >= 1, `it waited ${waited} seconds`);
  });
}

test("runs wait in one line, whichever repo they are of, and the next one takes the first machine to be free", async (t) => {
  const homes = otherMachines(t, ["mini", "studio"], 'until [ -e "$HOME/go" ]; do sleep 0.05; done; rm "$HOME/go"');
  const goOn = (name: string) => writeFileSync(path.join(homes[name]!, "go"), "");
  writeFileSync(path.join(homes.mini!, "load"), "0.10");
  const runs: Started[] = [];
  for (const does of ["running the tests on mini", "running the tests on studio", "waiting to run the tests, next in line", "waiting to run the tests, 2nd in line", "waiting to run the tests, 3rd in line"]) {
    const run = startTest(t);
    await until(`the next one is ${does}`, () => run.doing() === does);
    runs.push(run);
  }
  const shown = lineOf((await macs()).map((mac) => ({ ...mac, since: 0 })));
  const has = (name: string, checkout: string) => [name, `${path.basename(checkout)}, in ${checkout}`];
  assert.deepEqual([shown.waiting, shown.rows.map(({ name, more }) => [name, more])], [3, [has("this Mac", path.dirname(homes.mini!)), has("mini", runs[0]!.checkout), has("studio", runs[1]!.checkout)]]);
  const [first, second, third, fourth, fifth] = runs as [Started, Started, Started, Started, Started];

  remember();
  fourth.process.kill("SIGKILL"); // It is out of the line.
  await until("the fifth moves up", () => fifth.doing() === "waiting to run the tests, 2nd in line");
  goOn("studio");
  assert.equal(await second.ended, 0);
  await until("the third runs there", () => third.said().includes("test on studio"));
  await until("the fifth is next", () => fifth.doing() === "waiting to run the tests, next in line");
  goOn("mini");
  assert.equal(await first.ended, 0);
  await until("the fifth runs there", () => fifth.said().includes("test on mini"));
  for (const name of ["mini", "studio"]) goOn(name);
  assert.deepEqual([await third.ended, await fifth.ended], [0, 0]);
});
