// Starts hive: none
// The price of each rented machine, as ~/.hive/dispatcher/prices keeps it, and
// the list of them.

import assert from "node:assert/strict";
import { test } from "node:test";
import { listed, priced } from "../../src/runner/prices.ts";
import type { Listed } from "../../src/runner/prices.ts";
import { OWN } from "../../src/runner/reach.ts";
import type { UpTime } from "../../src/runner/rented.ts";

const costs = (name: string, price: string) => `${name} costs $${price} an hour while it is connected.`;
const none = (name: string) => `${name} has no price any more, so it doesn't count as rented.`;
const away = (name: string) => `No machine called ${name} is connected, so its price counts once one by that name connects.`;
const notPrice = (text: string) => new Error(`A price is a number above 0 with at most 4 places after the point, such as 0.357 or 2, with no $, and ${text} is none.`);
const notName = (text: string) => new Error(`No worker can be called ${text}, so it can't have a price.`);
const notOwn = (text: string) => new Error(`${text} is the dispatcher's own computer, so it can't have a price.`);

const there = (name: string): Listed => ({ name, isConnected: true });
const gone = (name: string): Listed => ({ name, isConnected: false });
const MINI = [there("you@mini")];

/** A machine as a dispatcher of an older hive lists it, which doesn't say whether it is connected. */
const OLDER: Listed = { name: "you@mini", isConnected: undefined };
const TOO_OLD = "The dispatcher is of an older hive, so it can't say whether you@mini is connected. Stop it, then start it again.";

/** This computer, which is called john and whose hostname is Studio.local. */
const HERE = { own: "john", host: "Studio.local" };

/**
 * Each row is the file before, the machines that the dispatcher lists beside this computer, the name and the price
 * given, and then the file after with what is said, or why it is refused.
 */
const ROWS: [what: string, before: string, others: Listed[], given: string, price: string, after: string | Error, said?: string][] = [
  ["a worker that is connected", "", MINI, "you@mini", "0.357", "0.357 you@mini\n", costs("you@mini", "0.357")],
  ["a worker without the user in front", "", MINI, "mini", "2", "2 you@mini\n", costs("you@mini", "2")],
  ["a worker in other capitals with .local", "", MINI, "MINI.local", "0.0001", "0.0001 you@mini\n", costs("you@mini", "0.0001")],
  ["a price with a 0 at its end", "", MINI, "mini", "1.50", "1.5 you@mini\n", costs("you@mini", "1.5")],
  ["a price that changes", "0.357 you@mini\n1 other\n", MINI, "mini", "0.4", "1 other\n0.4 you@mini\n", costs("you@mini", "0.4")],
  ["the price that it has already", "0.357 you@mini\n1 other\n", MINI, "mini", "0.357", "0.357 you@mini\n1 other\n", costs("you@mini", "0.357")],
  ["a file whose last line has no end", "1 other", MINI, "mini", "2", "1 other\n2 you@mini\n", costs("you@mini", "2")],
  ["lines that can't be read, which stay", "# rented\n\n$2 mini\n0 mini\n1 my mini\n", MINI, "mini", "2", "# rented\n\n$2 mini\n0 mini\n1 my mini\n2 you@mini\n", costs("you@mini", "2")],
  ["one that two lines name, which are both replaced", "1 mini\n2 you@mini\n", MINI, "mini", "3", "3 you@mini\n", costs("you@mini", "3")],
  ["one that has gone, by the dispatcher's name", "", [gone("you@mini")], "mini", "2", "2 you@mini\n", `${costs("you@mini", "2")}\n${away("you@mini")}`],
  ["one that the dispatcher doesn't list", "", MINI, "mini-2", "2", "2 mini-2\n", `${costs("mini-2", "2")}\n${away("mini-2")}`],
  ["one with a namesake that has gone", "", [gone("me@mini"), there("you@mini")], "mini", "2", "2 you@mini\n", costs("you@mini", "2")],
  ["one that a dispatcher of an older hive lists", "", [OLDER], "mini", "2", new Error(TOO_OLD)],
  ["one that a dispatcher of an older hive doesn't list", "", [OLDER], "mini-2", "2", "2 mini-2\n", `${costs("mini-2", "2")}\n${away("mini-2")}`],
  ["0 for one that a dispatcher of an older hive lists", "2 mini\n", [OLDER], "mini", "0", "", none("you@mini")],
  ["a name that no worker can have, which a line has", "1 -mini\n", MINI, "-mini", "2", notName("-mini")],
  ["one in the file, by another spelling, with no dispatcher", "2 you@mini-2\n", [], "Mini-2", "3", "3 you@mini-2\n", `${costs("you@mini-2", "3")}\n${away("you@mini-2")}`],
  ["0, which removes the line", "# rented\n0.357 you@mini\n1 other", MINI, "mini", "0", "# rented\n1 other\n", none("you@mini")],
  ["0 for one that isn't connected", "2 mini-2\n", [], "mini-2", "0", "", none("mini-2")],
  ["0 for one that has none", "1 other", MINI, "mini", "0", "1 other", none("you@mini")],
  ...["-1", "0.0", ".5", "02", "1.", "0.12345", "1e3", "x", "$2", "99999999999999999999"].map((price): [string, string, Listed[], string, string, Error] => [`the price ${price}`, "", MINI, "mini", price, notPrice(price)]),
  ...["my mini", "-mini", ""].map((name): [string, string, Listed[], string, string, Error] => [`the name ${JSON.stringify(name)}`, "", MINI, name, "2", notName(name)]),
  ...[OWN, "JOHN", "you@john", "Studio.local", "studio"].map((name): [string, string, Listed[], string, string, Error] => [`this computer as ${name}`, "", MINI, name, "2", notOwn(name)]),
  ["0 for this computer", "", MINI, "john", "0", notOwn("john")],
];

for (const [what, before, others, given, price, after, said] of ROWS) {
  test(`hive machine price ${after instanceof Error ? "refuses" : "takes"} ${what}`, () => {
    if (after instanceof Error) assert.throws(() => priced(before, others, given, price, HERE), { message: after.message });
    else assert.deepEqual(priced(before, others, given, price, HERE), { text: after, said });
  });
}

const NONE = "No machine has a price, so none counts as rented. Set one with hive machine price <name> <dollars>.";

const HOUR = 60 * 60_000;

/** A moment in local time, whichever that is where the test runs. */
const SINCE = new Date(2026, 11, 2, 14, 2, 59).getTime();

/** A machine that is up since then, as the dispatcher lists it, and one that isn't connected, with 1 hour at $3 that it had, of which `ago` tells it from an earlier one. */
const up = (name: string, price: number, cost: number): Listed => ({ name, isConnected: true, rented: { price, since: SINCE, cost } });
const had = (name: string, ago = 0): UpTime => ({ name, since: SINCE - ago, heard: SINCE - ago + HOUR, price: 3, from: SINCE - ago, before: ago === 0 ? 0.004 : 7 });

const COST = { today: 3.207, week: 41.07 };
const SUMS = "\n\nToday    $3.21\n7 days   $41.07";
const NO_COST = "The dispatcher is of an older hive, so it can't say what the rented machines cost. Stop it, then start it again.";

/** Each row is the file, the machines that the dispatcher lists, the times of those that aren't connected, and the list of the rented ones, or why there is none. All of them cost COST, unless the row says that the dispatcher gives none. */
const LISTS: [what: string, text: string, others: Listed[], gone: UpTime[], list: string | Error, noCost?: true][] = [
  ["a line whose name no worker can have", "2 -mini\n", MINI, [], NONE + SUMS],
  ["one that a dispatcher of an older hive lists", "1 mini\n", [OLDER], [], new Error(TOO_OLD)],
  ["one that a dispatcher of an older hive lists as connected, with no times", "1 mini\n", MINI, [], new Error("The dispatcher is of an older hive, so it can't say since when you@mini is up. Stop it, then start it again.")],
  ["one that a dispatcher of an older hive doesn't list", "1 mini-2\n", [OLDER], [], new Error(NO_COST), true],
  ["one that is up, and a dispatcher of an older hive that doesn't sum up", "1 mini\n", [up("you@mini", 1, 0)], [], new Error(NO_COST), true],
  ["no file, and a dispatcher of an older hive that doesn't sum up", "", MINI, [], NONE, true],
  ["no file", "", MINI, [], NONE + SUMS],
  ["only lines that count for nothing", "# 2 mini\n$2 mini\n0 mini\n1 my mini\n2 this Mac\n2 john\n2 studio\n", MINI, [], NONE + SUMS],
  [
    "some, by name",
    "2 mini-10\n0.357 mini\n1 a\n",
    [up("you@mini", 0.357, 5.358), gone("a")],
    [had("a")],
    ["a          $1 an hour       not connected       $3.00", "mini-10    $2 an hour       not connected       $0.00", "you@mini   $0.357 an hour   since 2 Dec 14:02   $5.36"].join("\n") + SUMS,
  ],
  ["one that two lines name, of which the first counts", "1 mini\n2 you@mini\n", [up("you@mini", 1, 0)], [], `you@mini   $1 an hour   since 2 Dec 14:02   $0.00${SUMS}`],
  ["one with a namesake that has gone", "1 mini\n", [gone("me@mini"), up("you@mini", 1, 12)], [had("me@mini")], `you@mini   $1 an hour   since 2 Dec 14:02   $12.00${SUMS}`],
  ["one with a namesake that has gone too, of which the last to go counts", "3 mini\n", [], [had("me@mini", 1000), had("you@mini")], `mini   $3 an hour   not connected   $3.00${SUMS}`],
];

for (const [what, text, others, times, list, noCost] of LISTS) {
  test(`hive machine price lists the rented machines for a file with ${what}`, () => {
    const lists = () => listed(text, others, times, noCost ? undefined : COST, HERE);
    if (list instanceof Error) assert.throws(lists, { message: list.message });
    else assert.equal(lists(), list);
  });
}
