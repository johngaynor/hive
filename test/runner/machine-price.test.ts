// Starts hive: machine, dispatcher, worker, test
// A machine is marked as rented with hive machine price, which also lists the
// rented ones, with whether each is connected.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { standsHere } from "../../src/runner/stands.ts";
import { CLI, LIMIT, NAMED, dispatcherIn, hasBegun, letEnd, otherComputer, ownHome, portOf, startNamed, startWorker, tokenOf, until } from "../dispatching.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";

/** A test that fails when it isn't done in time. Those here start many processes. */
const test = (name: string, work: (t: TestContext) => Promise<void>) => anyTest(name, { timeout: 2 * LIMIT }, work);

/** Runs hive machine on this computer. It doesn't block this process, in which fakeDispatcher answers. */
function machine(...args: string[]): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, "machine", ...args], { timeout: LIMIT, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
      resolve({ status: error === null ? 0 : typeof error.code === "number" ? error.code : null, stdout, stderr });
    });
  });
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
    assert.deepEqual([await machine("price", name, price), pricesIn(home)], [{ status, stdout, stderr }, prices], `hive machine price ${name} ${price}`);
  }
});

test("hive machine price lists each rented machine with its price, and as connected while its worker is there, also one that has a run, is switched off or can't do runs", async (t) => {
  const home = ownHome(t, NAMED);
  const lists = async (stdout: string, when: string) => assert.deepEqual(await machine("price"), { status: 0, stdout, stderr: "" }, when);
  await lists(NONE, "with no dispatcher and no price");
  const { process: dispatcher, said } = await dispatcherIn(home);
  await lists(NONE, "with a dispatcher and no price");

  const start = (name: string, set: (mini: ReturnType<typeof otherComputer>) => void = () => {}) => {
    const mini = otherComputer(t, tokenOf(home));
    set(mini);
    return { ...startWorker(mini, portOf(home), name), home: mini.home };
  };
  /** Waits until the dispatcher has each machine in its state. */
  const untilStands = (states: Record<string, string>) => until(`these stand so: ${JSON.stringify(states)}`, async () => {
    const machines = (await standsHere())!.machines;
    return Object.entries(states).every(([name, state]) => machines.find((one) => one.name === name)?.state === state);
  });
  assert.equal((await machine("off", "this Mac")).status, 0);
  const busy = start("up-busy");
  await untilStands({ "this Mac": "off", "up-busy": "idle" });
  const a = startNamed(t, "a");
  await until("a runs on up-busy", () => hasBegun(busy.home, "a"));
  start("up");
  start("up-off");
  start("up-unable", ({ env, home: its, put }) => (put("no-just", "exit 1"), (env.SHELL = path.join(its, "bin/no-just"))));
  const killed = [start("gone"), start("gone-off")];
  await until("the dispatcher has heard from all", () => ["up", "up-off", "gone", "gone-off"].every((name) => said().includes(`${name}: takes runs.\n`)) && said().includes("up-unable: can't run the tests: just isn't installed"));
  for (const name of ["up-off", "gone-off"]) assert.equal((await machine("off", name)).status, 0);
  for (const { process: worker, ended } of killed) {
    process.kill(-worker.pid!, "SIGKILL"); // Its request for a run breaks, so it has gone.
    await ended;
  }
  const STATES = { gone: "unreachable", "gone-off": "off", up: "idle", "up-busy": "busy", "up-off": "off", "up-unable": "unreachable" };
  await untilStands(STATES);

  for (const name of [...Object.keys(STATES), "never"]) assert.equal((await machine("price", name, name === "up" ? "0.357" : "2")).status, 0, name);
  await lists(
    [
      "gone       $2 an hour      not connected",
      "gone-off   $2 an hour      not connected",
      "never      $2 an hour      not connected",
      "up         $0.357 an hour  connected",
      "up-busy    $2 an hour      connected",
      "up-off     $2 an hour      connected",
      "up-unable  $2 an hour      connected\n",
    ].join("\n"),
    "while the dispatcher runs",
  );
  letEnd(busy.home, "a");
  assert.equal(await a.ended, 0, a.said());
  await stop(dispatcher);
  await lists([...Object.keys(STATES), "never"].sort().map((name) => `${name.padEnd(9)}  ${(name === "up" ? "$0.357 an hour" : "$2 an hour").padEnd(14)}  not connected\n`).join(""), "once the dispatcher has stopped");
});

/** The arguments of both forms of the command. */
const FORMS = [["price", "mini", "2"], ["price"]];

for (const args of FORMS) {
  test(`hive machine ${args.join(" ")} says why when the file of the prices can't be read, with exit 1, and leaves it`, async (t) => {
    const file = path.join(ownHome(t, "exit 0"), ".hive/dispatcher/prices");
    mkdirSync(file, { recursive: true }); // Which no one can read as a file, not even root.
    assert.deepEqual(await machine(...args), { status: 1, stdout: "", stderr: `The prices of the rented machines can't be read from ${file}: EISDIR: illegal operation on a directory, read\n` });
    assert.ok(statSync(file).isDirectory());
  });

  test(`hive machine ${args.join(" ")} says that a dispatcher of an older hive can't say whether the machine is connected, with exit 1, and leaves the file`, async (t) => {
    const worker = { state: "idle", why: null, isOff: false, tier: 1, since: 5, checkout: null };
    await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers: [{ ...worker, name: "this Mac" }, { ...worker, name: "you@mini" }], waiting: [] })));
    const home = process.env.HOME!;
    writeFileSync(path.join(home, ".hive/dispatcher/prices"), "1 mini\n");
    assert.deepEqual(await machine(...args), { status: 1, stdout: "", stderr: "The dispatcher is of an older hive, so it can't say whether you@mini is connected. Stop it, then start it again.\n" });
    assert.deepEqual(pricesIn(home), ["1 mini"]);
  });
}

test("hive machine price with a name and no price prints the usage, which has both forms, with exit 2", async () => {
  const { status, stdout, stderr } = await machine("price", "mini-1");
  assert.deepEqual([status, stdout], [2, ""]);
  assert.match(stderr, /^ {2}hive machine price <name> <dollars>$/m);
  assert.match(stderr, /^ {2}hive machine price {2,}\S/m);
});
