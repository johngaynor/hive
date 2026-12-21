// Starts hive: none
// The tier of each machine, as ~/.hive/dispatcher/tiers keeps it, and the order
// in which the free machines get runs by it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { OWN } from "../../src/runner/reach.ts";
import { inTierOrder, tierIn, tierLines, tiered } from "../../src/runner/tiers.ts";

const set = (name: string, tier: number) => `${name} is in tier ${tier} for test runs.`;
const already = (name: string, tier: number) => `${name} was in tier ${tier} for test runs already.`;
const away = (name: string) => `No machine called ${name} is connected, so its tier counts once one by that name connects.`;
const NO_DISPATCHER = "No dispatcher is running, so this counts once one runs.";
const notTier = (text: string) => `A tier is a whole number from 1 up, such as 2, and ${text} is none.`;
const notName = (text: string) => `No worker can be called ${text}, so it can't have a tier.`;

/**
 * Each row is the file before, the machines that the dispatcher lists beside this computer or null when none runs,
 * the name and the tier given, and then the file after with what is said, or why it is refused. This computer is called john.
 */
const ROWS: [what: string, before: string, others: string[] | null, given: string, tier: string, after: string | Error, said?: string][] = [
  ["a worker that the dispatcher lists", "", ["you@mini"], "you@mini", "2", "2 you@mini\n", set("you@mini", 2)],
  ["a worker without the user in front", "", ["you@mini"], "mini", "2", "2 you@mini\n", set("you@mini", 2)],
  ["a worker in other capitals with .local", "", ["you@mini"], "MINI.local", "3", "3 you@mini\n", set("you@mini", 3)],
  ["a worker whose tier was that already", "2 you@mini\n", ["you@mini"], "mini", "2", "2 you@mini\n", already("you@mini", 2)],
  ["a worker whose tier changes", "2 you@mini\n", ["you@mini"], "mini", "4", "4 you@mini\n", set("you@mini", 4)],
  ["tier 1, which removes the line", "# slow ones\n2 you@mini\n3 other\n", ["you@mini"], "mini", "1", "# slow ones\n3 other\n", set("you@mini", 1)],
  ["a file whose last line has no end", "3 other", ["you@mini"], "mini", "2", "3 other\n2 you@mini\n", set("you@mini", 2)],
  ["tier 1 for one that has none", "", ["you@mini"], "mini", "1", "", already("you@mini", 1)],
  ["this Mac", "", ["you@mini"], OWN, "2", "2 this Mac\n", set("john", 2)],
  ["this Mac by its name", "2 this Mac\n", ["you@mini"], "JOHN", "2", "2 this Mac\n", already("john", 2)],
  ["this Mac with no dispatcher", "", null, "john", "2", "2 this Mac\n", `${set("john", 2)}\n${NO_DISPATCHER}`],
  ["a machine that isn't connected", "", ["you@mini"], "mini-2", "2", "2 mini-2\n", `${set("mini-2", 2)}\n${away("mini-2")}`],
  ["one that isn't connected, with no dispatcher", "", null, "mini-2", "2", "2 mini-2\n", `${set("mini-2", 2)}\n${away("mini-2")}`],
  ["one in the file, by another spelling", "2 you@mini-2\n", null, "Mini-2", "3", "3 you@mini-2\n", `${set("you@mini-2", 3)}\n${away("you@mini-2")}`],
  ["tier 0", "", ["you@mini"], "mini", "0", new Error(notTier("0"))],
  ["tier -1", "", ["you@mini"], "mini", "-1", new Error(notTier("-1"))],
  ["tier 1.5", "", ["you@mini"], "mini", "1.5", new Error(notTier("1.5"))],
  ["tier x", "", ["you@mini"], "mini", "x", new Error(notTier("x"))],
  ["tier 02", "", ["you@mini"], "mini", "02", new Error(notTier("02"))],
  ["a tier too large to count", "", ["you@mini"], "mini", "99999999999999999999", new Error(notTier("99999999999999999999"))],
  ["a name with a space", "", ["you@mini"], "my mini", "2", new Error(notName("my mini"))],
  ["a name that starts with -", "", ["you@mini"], "-mini", "2", new Error(notName("-mini"))],
  ["no name", "", ["you@mini"], "", "2", new Error(notName(""))],
];

test("hive machine tier keeps the tier of the machine that it is given by the name that Tests shows, and refuses a tier or a name that can't be one", () => {
  for (const [what, before, others, given, tier, after, said] of ROWS) {
    if (after instanceof Error) assert.throws(() => tiered(before, others, given, tier, "john"), { message: after.message }, what);
    else assert.deepEqual(tiered(before, others, given, tier, "john"), { text: after, said }, what);
  }
});

test("a machine is in the tier that the file gives it, and in tier 1 with none, also for lines that can't be read", () => {
  const lines = tierLines("# slow\n\n3 you@mini\n2 this Mac\nx mini-3\n0 mini-4\n1.5 mini-5\n 4   mini-6 \n");
  /** Each row is a worker as the dispatcher has it, and its tier. */
  const ROWS: [worker: string, tier: number][] = [
    ["you@mini", 3],
    ["mini", 3],
    ["MINI.local", 3],
    [OWN, 2],
    ["this", 1],
    ["mini-3", 1],
    ["mini-4", 1],
    ["mini-5", 1],
    ["mini-6", 4],
    ["mini-2", 1],
  ];
  for (const [worker, tier] of ROWS) assert.equal(tierIn(lines, worker), tier, worker);
  assert.equal(tierIn(tierLines(""), OWN), 1);
});

test("the free machines get runs in the order of their tiers, and in the order in which they asked within a tier", () => {
  /** Each row is the free machines in the order in which they asked, with their tiers, and the order in which they get runs. */
  const ROWS: [free: [name: string, tier: number][], order: string[]][] = [
    [[], []],
    [[["a", 1], ["b", 1], ["c", 1]], ["a", "b", "c"]],
    [[["a", 2], ["b", 1]], ["b", "a"]],
    [[["a", 3], ["b", 2], ["c", 1]], ["c", "b", "a"]],
    [[["a", 2], ["b", 1], ["c", 2], ["d", 1]], ["b", "d", "a", "c"]],
    [[["a", 5], ["b", 5]], ["a", "b"]],
  ];
  for (const [free, order] of ROWS) {
    const tiers = new Map(free);
    const requests = free.map(([worker]) => ({ worker }));
    assert.deepEqual(inTierOrder(requests, (worker) => tiers.get(worker)!).map(({ worker }) => worker), order, JSON.stringify(free));
    assert.deepEqual(requests.map(({ worker }) => worker), free.map(([worker]) => worker), "it leaves the list as it was");
  }
});
