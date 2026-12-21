// Starts hive: machine, dispatcher, worker
// A machine is marked as rented with hive machine price, which also lists the
// rented ones, with whether each is connected.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { standsHere } from "../../src/runner/stands.ts";
import { CLI, LIMIT, dispatcherIn, otherComputer, ownHome, portOf, startWorker, tokenOf, until } from "../dispatching.ts";

/** A test that fails when it isn't done in time. Those here start many processes. */
const test = (name: string, work: (t: TestContext) => Promise<void>) => anyTest(name, { timeout: 2 * LIMIT }, work);

/** Runs hive machine on this computer. */
function machine(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, "machine", ...args], { encoding: "utf8", timeout: LIMIT, killSignal: "SIGKILL" });
  return { status, stdout, stderr };
}

/** The lines of the file of the prices, in that home folder. */
function pricesIn(home: string): string[] {
  const file = path.join(home, ".hive/dispatcher/prices");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
}

/** Stops the dispatcher, as Ctrl-C does. */
async function stop(dispatcher: ChildProcess): Promise<void> {
  const ended = once(dispatcher, "exit");
  process.kill(-dispatcher.pid!, "SIGINT");
  await ended;
}

const NONE = "No machine has a price, so none counts as rented. Set one with hive machine price <name> <dollars>.\n";

test("hive machine price takes a machine by the name that Tests shows, or one that isn't connected, says what it did, and refuses a price or a name that can't be one, and this computer", async (t) => {
  const home = ownHome(t, "exit 0");
  mkdirSync(path.join(home, ".hive"));
  writeFileSync(path.join(home, ".hive/name"), "john\n");
  const { process: dispatcher, said } = await dispatcherIn(home);
  startWorker(otherComputer(t, tokenOf(home)), portOf(home), "you@mini");
  await until("you@mini takes runs", () => said().includes("you@mini: takes runs.\n"));

  const costs = (name: string, price: string) => `${name} costs $${price} an hour while it is connected.\n`;
  const none = (name: string) => `${name} has no price any more, so it doesn't count as rented.\n`;
  const away = (name: string) => `No machine called ${name} is connected, so its price counts once one by that name connects.\n`;
  const notPrice = (price: string) => `A price is a number above 0 with at most 4 places after the point, such as 0.357 or 2, with no $, and ${price} is none.\n`;
  const notOwn = (name: string) => `${name} is the dispatcher's own computer, so it can't have a price.\n`;
  const BOTH = ["0.4 you@mini", "2 mini-2"];
  /** Each row is whether the dispatcher runs, the name and the price given, what it says on stdout and stderr with its exit code, and the lines of the file after it. Each comes after the one before it. */
  const ROWS: [runs: boolean, name: string, price: string, stdout: string, stderr: string, status: number, prices: string[]][] = [
    [true, "you@mini", "0.357", costs("you@mini", "0.357"), "", 0, ["0.357 you@mini"]],
    [true, "MINI.local", "0.4", costs("you@mini", "0.4"), "", 0, ["0.4 you@mini"]],
    [true, "mini-2", "2", `${costs("mini-2", "2")}${away("mini-2")}`, "", 0, BOTH],
    [true, "mini", "0.12345", "", notPrice("0.12345"), 1, BOTH],
    [true, "mini", "$2", "", notPrice("$2"), 1, BOTH],
    [true, "my mini", "2", "", "No worker can be called my mini, so it can't have a price.\n", 1, BOTH],
    [true, "this Mac", "2", "", notOwn("this Mac"), 1, BOTH],
    [true, "john", "2", "", notOwn("john"), 1, BOTH],
    [true, hostname(), "2", "", notOwn(hostname()), 1, BOTH],
    [true, "mini", "0", none("you@mini"), "", 0, ["2 mini-2"]],
    [false, "mini-3", "0.357", `${costs("mini-3", "0.357")}${away("mini-3")}`, "", 0, ["2 mini-2", "0.357 mini-3"]],
    [false, "mini-2", "0", none("mini-2"), "", 0, ["0.357 mini-3"]],
  ];
  for (const [runs, name, price, stdout, stderr, status, prices] of ROWS) {
    if (!runs && dispatcher.exitCode === null) await stop(dispatcher);
    assert.deepEqual([machine("price", name, price), pricesIn(home)], [{ status, stdout, stderr }, prices], `hive machine price ${name} ${price}`);
  }
});

test("hive machine price lists each rented machine with its price, and as connected while its worker is there, also one that is switched off or can't do runs", async (t) => {
  const home = ownHome(t, "exit 0");
  const lists = (stdout: string, when: string) => assert.deepEqual(machine("price"), { status: 0, stdout, stderr: "" }, when);
  lists(NONE, "with no dispatcher and no price");
  const { process: dispatcher, said } = await dispatcherIn(home);
  lists(NONE, "with a dispatcher and no price");

  const start = (name: string, set: (mini: ReturnType<typeof otherComputer>) => void = () => {}) => {
    const mini = otherComputer(t, tokenOf(home));
    set(mini);
    return startWorker(mini, portOf(home), name);
  };
  start("up");
  start("up-off");
  start("up-unable", ({ env, home: its, put }) => (put("no-just", "exit 1"), (env.SHELL = path.join(its, "bin/no-just"))));
  const killed = [start("gone"), start("gone-off")];
  await until("the dispatcher has heard from all", () => ["up", "up-off", "gone", "gone-off"].every((name) => said().includes(`${name}: takes runs.\n`)) && said().includes("up-unable: can't run the tests: just isn't installed"));
  for (const name of ["up-off", "gone-off"]) assert.equal(machine("off", name).status, 0);
  for (const { process: worker, ended } of killed) {
    process.kill(-worker.pid!, "SIGKILL"); // Its request for a run breaks, so it has gone.
    await ended;
  }
  const STATES = { gone: "unreachable", "gone-off": "off", up: "idle", "up-off": "off", "up-unable": "unreachable" };
  await until("each stands as it is to", async () => {
    const machines = (await standsHere())!.machines;
    return Object.entries(STATES).every(([name, state]) => machines.find((one) => one.name === name)?.state === state);
  });

  for (const name of [...Object.keys(STATES), "never"]) assert.equal(machine("price", name, name === "up" ? "0.357" : "2").status, 0, name);
  lists(
    [
      "gone       $2 an hour      not connected",
      "gone-off   $2 an hour      not connected",
      "never      $2 an hour      not connected",
      "up         $0.357 an hour  connected",
      "up-off     $2 an hour      connected",
      "up-unable  $2 an hour      connected\n",
    ].join("\n"),
    "while the dispatcher runs",
  );
  await stop(dispatcher);
  lists([...Object.keys(STATES), "never"].sort().map((name) => `${name.padEnd(9)}  ${(name === "up" ? "$0.357 an hour" : "$2 an hour").padEnd(14)}  not connected\n`).join(""), "once the dispatcher has stopped");
});

test("hive machine price with a name and no price prints the usage, which has both forms, with exit 2", async () => {
  const { status, stdout, stderr } = machine("price", "mini-1");
  assert.deepEqual([status, stdout], [2, ""]);
  assert.match(stderr, /^ {2}hive machine price <name> <dollars>$/m);
  assert.match(stderr, /^ {2}hive machine price {2,}\S/m);
});
