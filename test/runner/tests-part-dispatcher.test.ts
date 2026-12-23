// Starts hive: test, dispatcher, worker
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { HERE, PINNED_AREA, TAKES, WAITS, cardAt, hiveTest, logOf, otherComputer, pinsTo, portOf, runsOn, startDispatcher, startWorker, test, tokenOf, until, uses } from "../dispatching.ts";
import { setEnv } from "../fake-claude.ts";
import { DISPATCHED } from "../fake-machines.ts";
import { HEADING, lists, prints } from "../last-part.ts";
import "../leftovers.ts";

lists(DISPATCHED);
prints(DISPATCHED);

/** Tests that print which part of the tests they are: the number of their shard, pinned for PINNED_AREA, or else rest. They report one test that passed, and one that failed too when their part is in the file "fails" of the checkout. */
const PART_FAILS = `n=\${TEST_SHARD%/*}
[ "$2" != ${PINNED_AREA} ] || n=pinned
n=\${n:-rest}
echo "printed by $n"
echo passed >> "$HIVE_TESTS_REPORT"
case " $(cat fails) " in *" $n "*) printf "failed test %s\\n  test/%s.test.ts:1\\n  no\\n" "$n" "$n" >> "$HIVE_TESTS_REPORT"; exit 1 ;; esac`;

/** How hive test names each part: over what it printed, and as it ends. Then what hive compute has of its run. */
const NAMES: Record<string, { heading: string; ends: string; counted: object }> = {
  "1": { heading: "Shard 1 of 2", ends: "Shard 1 of 2", counted: { shard: "1/2" } },
  "2": { heading: "Shard 2 of 2", ends: "Shard 2 of 2", counted: { shard: "2/2" } },
  pinned: { heading: `${PINNED_AREA} on this Mac`, ends: PINNED_AREA, counted: { areas: [PINNED_AREA] } },
  rest: { heading: "The other tests", ends: "The other tests", counted: {} },
};

const SHARDS = ["1", "2"];
const WITH_REST = ["pinned", "rest"];
const WITH_SHARDS = ["pinned", "1", "2"];

/** Each row is the parts that a run of all the tests goes as, in the order that they are printed, which of them fail, and whether an agent runs them. */
const SHARDED: [what: string, parts: string[], fails: string[], forAgent: boolean][] = [
  ["as 2 shards, when both pass", SHARDS, [], false],
  ["as 2 shards, when shard 2 fails", SHARDS, ["2"], false],
  ["as 2 shards, when both fail", SHARDS, ["1", "2"], false],
  ["as 2 shards, when both pass, for an agent", SHARDS, [], true],
  ["as 2 shards, when shard 2 fails, for an agent", SHARDS, ["2"], true],
  ["as 2 shards, when both fail, for an agent", SHARDS, ["1", "2"], true],
  ["as a pinned area and the rest, when both pass", WITH_REST, [], false],
  ["as a pinned area and the rest, when the pinned one fails", WITH_REST, ["pinned"], false],
  ["as a pinned area and the rest, when the rest fails, for an agent", WITH_REST, ["rest"], true],
  ["as a pinned area and 2 shards, when all pass", WITH_SHARDS, [], false],
  ["as a pinned area and 2 shards, when the pinned one fails, for an agent", WITH_SHARDS, ["pinned"], true],
  ["as a pinned area and 2 shards, when shard 2 fails", WITH_SHARDS, ["2"], false],
];

for (const [what, parts, fails, forAgent] of SHARDED) {
  test(`through a dispatcher, hive test of all the tests goes ${what}, passes only when each part did, prints each one's output in turn, then the tests that failed in every one, and logs the sum of their tests`, async (t) => {
    const { home, said } = await startDispatcher(t, PART_FAILS);
    startWorker(otherComputer(t, tokenOf(home)), portOf(home), "mini"); // So that 2 machines are free for the 2 shards.
    await until("mini takes runs", () => said().includes(TAKES));
    const [isSplit, isPinned] = [parts.includes("1"), parts.includes("pinned")];
    const { repo, folder } = cardAt(t, "a", isSplit ? 2 : undefined, undefined, undefined, isPinned ? "this Mac" : undefined);
    writeFileSync(path.join(folder, "fails"), fails.join(" "));
    setEnv(t, "HIVE_FOR_AGENT", forAgent ? "yes" : undefined);
    const { status, stdout, stderr } = hiveTest(folder);
    const code = fails.length === 0 ? 0 : 1;
    assert.equal(status, code, stdout + stderr);
    const part = fails.length === 0 ? "" : `${HEADING}${fails.map((n) => `  test ${n}\n    test/${n}.test.ts:1\n    no\n`).join("")}`;
    const printed = parts.map((n) => `${NAMES[n]!.heading}:\n${HERE}printed by ${n}\n`).join("");
    assert.equal(stdout.replaceAll(WAITS, "").replaceAll(runsOn("mini"), HERE), `${printed}${part}`, "each part ran on one of the two");
    const says = isSplit ? "The tests run as 2 shards, as the repo's hive.yaml says, and what they print shows once all have ended." : "The tests go as 2 runs, and what they print shows once all have ended.";
    const ended = parts.map((n) => `${NAMES[n]!.ends} ${fails.includes(n) ? "failed" : "passed"} on X.`);
    const first = isPinned ? pinsTo("this Mac") : "";
    assert.ok(stderr.startsWith(first), stderr);
    const [second, ...rest] = stderr.slice(first.length).replaceAll(/ on (this Mac|mini)\.$/gm, " on X.").trimEnd().split("\n");
    assert.deepEqual([second, rest.sort()], [says, ended.sort()], "the parts end in any order");
    if (isPinned) assert.match(stderr, new RegExp(`^${PINNED_AREA} (passed|failed) on this Mac\\.$`, "m"));
    assert.deepEqual(logOf(repo).map(({ event, tests }) => [event, tests]), [["started", undefined], [code === 0 ? "passed" : "failed", parts.length + fails.length]]);
    const counted = parts.map((n) => ({ ...NAMES[n]!.counted, ...(isPinned && n !== "pinned" ? { without: [PINNED_AREA] } : {}), tests: fails.includes(n) ? 2 : 1 }));
    const inOrder = (all: object[]) => all.map((one) => JSON.stringify(Object.entries(one).sort())).sort();
    assert.deepEqual(inOrder(uses().map((use) => Object.fromEntries(Object.entries(use).filter(([name]) => ["areas", "shard", "without", "tests"].includes(name))))), inOrder(counted), "each part is counted by itself, in the order they ended");
  });
}
