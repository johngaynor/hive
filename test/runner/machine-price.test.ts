// Starts hive: machine, dispatcher, worker, test
// A machine is marked as rented with hive machine price, which also lists the
// rented ones, with since when each is up and what it has cost.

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
  mkdirSync(path.join(home, ".hive"), { recursive: true });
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

test("hive machine price lists each rented machine with its price and its cost, and since when it is up while its worker is there, also one that has a run, is switched off or can't do runs", async (t) => {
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

  const NAMES = [...Object.keys(STATES), "never"].sort();
  const priceOf = (name: string) => (name === "up" ? "0.0002" : "0.001"); // So low that each cost is $0.00 for as long as the test goes on.
  for (const name of NAMES) assert.equal((await machine("price", name, priceOf(name))).status, 0, name);
  /** Each line of the list, with its moment, which the test can't know, as "since then". */
  const rows = async () => (await machine("price")).stdout.trim().split("\n").map((line) => line.split(/ {2,}/).map((cell) => cell.replace(/^since \d{1,2} [A-Z][a-z]{2} \d\d:\d\d$/, "since then")));
  const expected = (stands: (name: string) => string) => [...NAMES.map((name) => [name, `$${priceOf(name)} an hour`, stands(name), "$0.00"]), [""], ["Today", "$0.00"], ["7 days", "$0.00"]];
  assert.deepEqual(await rows(), expected((name) => (name.startsWith("up") ? "since then" : "not connected")), "while the dispatcher runs");
  letEnd(busy.home, "a");
  assert.equal(await a.ended, 0, a.said());
  await stop(dispatcher);
  assert.deepEqual(await rows(), expected(() => "not connected"), "once the dispatcher has stopped");
});

test("hive machine price says since when a machine is up and its cost so far, which goes on from the same moment when the dispatcher starts again", async (t) => {
  const home = ownHome(t, "exit 0");
  const { process: dispatcher, said } = await dispatcherIn(home);
  const port = portOf(home);
  const before = Date.now();
  startWorker(otherComputer(t, tokenOf(home)), port, "mini");
  await until("mini takes runs", () => said().includes("mini: takes runs.\n"));
  assert.equal((await machine("price", "mini", "36000")).status, 0); // $10 a second.

  /** The moment and the cost that the command prints for mini, or null for a cost with no moment. */
  const printed = async () => {
    const { stdout } = await machine("price");
    const [, moment = "", cost] = /^mini {3}\$36000 an hour {3}(since \d{1,2} [A-Z][a-z]{2} \d\d:\d\d|not connected) {3}\$(\d+\.\d\d)\n\nToday {4}\$\d+\.\d\d\n7 days {3}\$\d+\.\d\d\n$/.exec(stdout) ?? assert.fail(stdout);
    return { moment, cost: Number(cost) };
  };
  const rented = async () => (await standsHere())!.machines.find(({ name }) => name === "mini")?.rented;
  const [first, its] = [await printed(), (await rented())!];
  assert.match(first.moment, /^since /);
  assert.equal(its.price, 36000);
  assert.ok(its.since >= before && its.since <= Date.now(), "it is up since its worker connected");
  assert.ok(first.cost > 0 && first.cost <= its.cost + 0.01, `$${first.cost} is no more than $${its.cost}, which it cost a moment later`);

  await stop(dispatcher);
  const off = await printed();
  assert.equal(off.moment, "not connected");
  assert.ok(off.cost >= first.cost, "it has the cost that it had");
  await dispatcherIn(home, port);
  await until("mini is back", async () => (await rented()) !== undefined);
  const again = await printed();
  assert.equal(again.moment, first.moment);
  assert.ok(again.cost > off.cost, `the cost has grown from $${off.cost} to $${again.cost}`);
  assert.equal((await rented())!.since, its.since);
});

test("hive machine price sums up what all rented machines cost, also the time that a machine had before its price was taken away, and once the dispatcher has stopped", async (t) => {
  const home = ownHome(t, "exit 0");
  const { process: dispatcher, said } = await dispatcherIn(home);
  startWorker(otherComputer(t, tokenOf(home)), portOf(home), "mini");
  await until("mini takes runs", () => said().includes("mini: takes runs.\n"));
  const ended = path.join(home, ".hive/rented.jsonl");
  assert.equal((await machine("price", "mini", "36000")).status, 0); // $10 a second.
  await until("the price counts", async () => (await standsHere())!.machines.find(({ name }) => name === "mini")?.rented !== undefined);
  assert.equal((await machine("price", "mini", "0")).status, 0);
  await until("the time has ended", () => existsSync(ended) && readFileSync(ended, "utf8").endsWith("\n"));
  assert.equal((await machine("price", "mini", "0.0001")).status, 0);

  const [line, ...more] = readFileSync(ended, "utf8").trim().split("\n").map((text) => JSON.parse(text) as { name: string; from: string; to: string; price: number; cost: number });
  assert.deepEqual([line!.name, line!.price, more], ["mini", 36000, []]);
  assert.ok(line!.cost > 0);
  assert.equal(line!.cost, ((Date.parse(line!.to) - Date.parse(line!.from)) / 3_600_000) * 36000);
  /** Its new price is so low that the time that ended is all that counts, to the cent. */
  const sums = `\n\nToday    $${line!.cost.toFixed(2)}\n7 days   $${line!.cost.toFixed(2)}\n`;
  const { stdout } = await machine("price");
  assert.ok(stdout.startsWith("mini ") && stdout.endsWith(sums), stdout);
  await stop(dispatcher);
  const off = await machine("price");
  assert.ok(off.stdout.includes("not connected") && off.stdout.endsWith(sums), off.stdout);
  assert.equal((await machine("price", "mini", "0")).status, 0);
  assert.equal((await machine("price")).stdout, `${NONE.trimEnd()}${sums}`, "what was spent shows also once no machine has a price");
});

const TIMES = "Since when the rented machines are up can't be read from";

/** Each row is a file, what is in place of it, its text or null for a folder, what the command says of it with why, and whether a dispatcher runs, which started with the file so. */
const UNREADABLE: [file: string, what: string, text: string | null, says: string, why: string, runs?: true][] = [
  ["dispatcher/up", "is a folder", null, TIMES, "EISDIR: illegal operation on a directory, read"],
  ["dispatcher/up", "has no list", "{}", TIMES, "it isn't a list of times"],
  ["dispatcher/up", "has a list of something else", "[null]", TIMES, "it isn't a list of times"],
  ["rented.jsonl", "is a folder", null, "What the rented machines cost can't be read from", "EISDIR: illegal operation on a directory, read"],
  ["rented.jsonl", "is a folder and a dispatcher runs", null, "What the rented machines cost can't be read from", "EISDIR: illegal operation on a directory, read", true],
];

for (const [name, what, text, says, why, runs] of UNREADABLE) {
  test(`hive machine price says why when ~/.hive/${name} ${what}, with exit 1`, async (t) => {
    const home = ownHome(t, "exit 0");
    const file = path.join(home, ".hive", name);
    mkdirSync(text === null ? file : path.dirname(file), { recursive: true });
    if (text !== null) writeFileSync(file, text);
    if (runs) {
      const [since, heard] = [Date.now() - 180_000, Date.now() - 60_000];
      mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
      writeFileSync(path.join(home, ".hive/dispatcher/prices"), "60 mini\n");
      writeFileSync(path.join(home, ".hive/dispatcher/up"), JSON.stringify([{ name: "mini", since, heard, price: 60, from: since, before: 0 }]));
      await dispatcherIn(home);
      assert.equal((await standsHere())?.rentedCost?.week.toFixed(2), "2.00", "the dispatcher runs, and goes on from the times that were saved");
    }
    assert.deepEqual(await machine("price"), { status: 1, stdout: "", stderr: `${says} ${file}: ${why}\n` });
  });
}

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
