// Starts hive: remote, rent usage, machine price
// The tool get_rent_usage of hive remote gives the figures that hive rent usage and
// hive machine price print on the same computer, and nothing that is to stay there.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { TestContext } from "node:test";
import { CLI, LIMIT, ownHome, test } from "../dispatching.ts";
import { fakeAws } from "../fake-aws.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";
import { getRentUsage, startRemote } from "./remote-shared.ts";

const HOUR = 60 * 60_000;
const ago = (days: number) => Date.now() - days * 24 * HOUR;

/** A line of rented.jsonl that begins at that moment and goes on for so many hours, with a run for `busy` of them. */
const line = (from: number, hours: number, busy: number, cost: number, level: string) =>
  ({ name: "gone-1", from: new Date(from).toISOString(), to: new Date(from + hours * HOUR).toISOString(), price: 1, cost, busy: busy * 3600, runs: 1, level });

/** One from before hive kept the runs, and one that ended before the 30 days. */
const BEFORE = { ...line(ago(3), 4, 0, 0.32, ""), busy: undefined, runs: undefined, level: undefined };
const TOO_OLD = line(ago(40), 4, 1, 9, "burst");

/** Puts `text` in that file of the tests' ~/.hive, or a folder in its place for null, which no one can read as a file, not even root. */
function put(name: string, text: string | null): void {
  const file = path.join(process.env.HOME!, ".hive", name);
  mkdirSync(text === null ? file : path.dirname(file), { recursive: true });
  if (text !== null) writeFileSync(file, text);
}

const asLines = (lines: object[]) => lines.map((one) => `${JSON.stringify(one)}\n`).join("");

/** The text of the file `up` with a machine that was heard from a minute ago, after an hour at that price. */
function anHour(name: string, price: number): string {
  const heard = Date.now() - 60_000;
  return JSON.stringify([{ name, since: heard - HOUR, heard, price, from: heard - HOUR, before: 0 }]);
}

/** What a command of hive prints on this computer. It doesn't block this process, in which fakeDispatcher answers. */
function printed(...args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [CLI, ...args], { timeout: LIMIT, killSignal: "SIGKILL" }, (error, stdout) => (error === null ? resolve(stdout) : reject(error)));
  });
}

/** The cells of each line that hive machine price prints, which are the machines, an empty one and the two sums. */
const pricesPrinted = async () => (await printed("machine", "price")).trimEnd().split("\n").map((row) => row.split(/ {3,}/));

/** The same cells by what the tool gives, where `stands` is what the command says of since when a machine is up. */
function asPrices({ up_now: up, spent }: any, stands: string[]): string[][] {
  return [
    ...up.map(({ name, price, cost }: any, i: number) => [name, `$${price} an hour`, stands[i]!, `$${cost.toFixed(2)}`]),
    [""],
    ["Today", `$${spent.today.toFixed(2)}`],
    ["7 days", `$${spent["7_days"].toFixed(2)}`],
  ];
}

test("get_rent_usage gives the figures that hive rent usage and hive machine price print, with no dispatcher, asks AWS nothing and changes no file", async (t) => {
  ownHome(t, "exit 0");
  const calls = fakeAws(t, { says: "not to be asked" });
  const today = new Date().setHours(0, 0, 0, 0); // So that the line of today is wholly of today, whatever the hour is.
  const files = {
    "rented.jsonl": asLines([line(today, 2, 0.5, 0.4, "low"), line(ago(3), 4, 1, 0.53, "low"), line(ago(20), 20, 5.5, 2.6, "moderate"), BEFORE, TOO_OLD]),
    "dispatcher/up": anHour("rent-1", 3),
    "dispatcher/prices": "0.357 rent-2\n3 rent-1\n",
  };
  for (const [name, text] of Object.entries(files)) put(name, text);
  const { isError, found } = await getRentUsage(await startRemote(t));
  assert.equal(isError, false);
  const { periods, levels, before, up_now: up, spent, ...others } = found;
  assert.deepEqual(periods, {
    today: { up_hours: 2, run_hours: 0.5, cost: 0.4, idle_cost: 0.3 },
    "7_days": { up_hours: 6, run_hours: 1.5, cost: 0.93, idle_cost: 0.7 },
    "30_days": { up_hours: 26, run_hours: 7, cost: 3.53, idle_cost: 2.58 },
  });
  assert.deepEqual(levels, [
    { level: "moderate", up_hours: 20, run_hours: 5.5, cost: 2.6, idle_cost: 1.89 },
    { level: "low", up_hours: 6, run_hours: 1.5, cost: 0.93, idle_cost: 0.7 },
  ]);
  assert.deepEqual(before, { stretches: 1, cost: 0.32 });
  assert.deepEqual(up, [{ name: "rent-1", price: 3, since: null, cost: 3 }, { name: "rent-2", price: 0.357, since: null, cost: 0 }]);
  assert.equal(spent["7_days"], 4.25);
  assert.deepEqual(others, {});

  const usage = await printed("rent", "usage");
  const rows = usage.split("\n").map((row) => row.trim().split(/ {2,}/));
  const inEach = (name: string, sign: string) => Object.values<any>(periods).map((sums) => `${sign}${sums[name].toFixed(2)}`);
  for (const row of [["Up (hours)", ...inEach("up_hours", "")], ["With a run", ...inEach("run_hours", "")], ["Cost", ...inEach("cost", "$")], ["Idle cost", ...inEach("idle_cost", "$")]]) {
    assert.ok(rows.some((one) => one.join("|") === row.join("|")), `${row.join(" ")} is in ${usage}`);
  }
  const head = rows.findIndex((row) => row[0] === "Up (hours)" && row[1] === "With a run"); // Of the table by level.
  assert.deepEqual(rows.slice(head + 1, rows.findIndex((row, i) => i > head && row[0] === "")),levels.map((one: any) => [one.level, one.up_hours.toFixed(2), `${Math.round((one.run_hours / one.up_hours) * 100)}%`, `$${one.cost.toFixed(2)}`, `$${one.idle_cost.toFixed(2)}`]));
  assert.ok(usage.includes("\n1 stretch from before hive kept this isn't counted. It cost $0.32.\n"), usage);
  assert.deepEqual(await pricesPrinted(), asPrices(found, ["not connected", "not connected"]));

  assert.deepEqual(calls(), []);
  for (const [name, text] of Object.entries(files)) assert.equal(readFileSync(path.join(process.env.HOME!, ".hive", name), "utf8"), text, name);
});

test("get_rent_usage gives no periods and no levels when nothing was counted in the last 30 days, and still the time from before", async (t) => {
  ownHome(t, "exit 0");
  put("rented.jsonl", asLines([BEFORE, TOO_OLD]));
  const { found } = await getRentUsage(await startRemote(t));
  assert.deepEqual([found.periods, found.levels, found.before], [null, [], { stretches: 1, cost: 0.32 }]);
});

const SINCE = Date.UTC(2026, 11, 20, 19, 2, 11);

/** A worker as the dispatcher lists it, with what `more` has. */
const worker = (name: string, more: object) => ({ name, state: "idle", why: null, isOff: false, tier: 1, since: 5, checkout: null, ...more });

/** Has a dispatcher run that says this of its state, in a home folder of its own. */
const dispatcherSays = (t: TestContext, state: object) => fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ waiting: [], ...state })));

test("get_rent_usage gives the machines and the sums that hive machine price prints while a dispatcher runs, with since when one is up in UTC", async (t) => {
  await dispatcherSays(t, {
    workers: [worker("this Mac", {}), worker("ubuntu@rent-1", { isConnected: true, rented: { price: 0.357, since: SINCE, cost: 5.358 } }), worker("rent-2", { state: "unreachable", isConnected: false })],
    rentedCost: { today: 3.207, week: 41.07 },
  });
  put("dispatcher/prices", "0.357 rent-1\n2 rent-2\n");
  put("dispatcher/up", anHour("rent-2", 2));
  const { found } = await getRentUsage(await startRemote(t));
  assert.deepEqual(found.up_now, [{ name: "rent-2", price: 2, since: null, cost: 2 }, { name: "ubuntu@rent-1", price: 0.357, since: "2026-12-20T19:02:11.000Z", cost: 5.36 }]);
  assert.deepEqual(found.spent, { today: 3.21, "7_days": 41.07 });
  const rows = await pricesPrinted();
  const since = rows[1]![2]!;
  assert.match(since, /^since \d{1,2} Dec \d\d:\d\d$/);
  assert.deepEqual(rows, asPrices(found, ["not connected", since]));
});

test("get_rent_usage hides a token, a path and an address in the name of a machine and of a level", async (t) => {
  const home = ownHome(t, "exit 0");
  const remote = await startRemote(t);
  /** Each row is a name, and what is given for it. */
  const NAMES: [name: string, given: string][] = [
    [`rent-${remote.token}`, "rent-<token>"],
    [`${home}/rent`, "<path>"],
    ["you@100.64.0.7", "you@<address>"],
    ["rent-10.0.0.5", "rent-<address>"],
    ["you@fd7a:115c::7", "you@<address>"],
    ["ubuntu@rent-48213", "ubuntu@rent-48213"],
  ];
  put("dispatcher/prices", NAMES.map(([name]) => `1 ${name}\n`).join(""));
  put("rented.jsonl", asLines(NAMES.map(([name]) => line(ago(3), 1, 0, 1, name))));
  const { found } = await getRentUsage(remote);
  const given = NAMES.map(([, one]) => one).sort();
  assert.deepEqual(found.up_now.map(({ name }: { name: string }) => name).sort(), given);
  assert.deepEqual(found.levels.map(({ level }: { level: string }) => level).sort(), given);
});

const SUMS = { rentedCost: { today: 1, week: 2 } };
const OLDER = "The dispatcher is of an older hive, so it can't say";

/** A port of this computer that nothing listens on. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address() as AddressInfo;
  await once(server.close(), "close");
  return port;
}

/** Each row is what can't be read or said, what makes it so in a home folder of its own, and what the tool says. */
const FAILS: [what: string, set: (t: TestContext) => unknown, says: string][] = [
  ["the file of what the machines cost can't be read", (t) => (ownHome(t, "exit 0"), put("rented.jsonl", null)), "What the rented machines cost can't be read from <path>: EISDIR: illegal operation on a directory, read"],
  ["the file of since when they are up can't be read", (t) => (ownHome(t, "exit 0"), put("dispatcher/up", null)), "Since when the rented machines are up can't be read from <path>: EISDIR: illegal operation on a directory, read"],
  ["the file of the prices can't be read", (t) => (ownHome(t, "exit 0"), put("dispatcher/prices", null)), "The prices of the rented machines can't be read from <path>: EISDIR: illegal operation on a directory, read"],
  ["the dispatcher is of a hive that can't say how its machines stand", (t) => fakeDispatcher(t, (to) => to.writeHead(404).end()), `${OLDER} which machines run the tests.`],
  ["the dispatcher is of a hive that can't say whether a machine is connected", async (t) => (await dispatcherSays(t, { workers: [worker("you@100.64.0.7", {})], ...SUMS }), put("dispatcher/prices", "1 you@100.64.0.7\n")), `${OLDER} whether you@<address> is connected.`],
  ["the dispatcher is of a hive that can't say what all cost, also with no price", (t) => dispatcherSays(t, { workers: [] }), `${OLDER} what the rented machines cost.`],
  ["the dispatcher can't be reached", async (t) => (await dispatcherSays(t, { workers: [], ...SUMS }), put("dispatcher/port", String(await closedPort()))), "The dispatcher can't be reached: connect ECONNREFUSED <address>"],
];

for (const [what, set, text] of FAILS) {
  test(`get_rent_usage fails with the first sentence of why when ${what}`, async (t) => {
    await set(t);
    assert.deepEqual(await getRentUsage(await startRemote(t)), { isError: true, text, found: null });
  });
}
