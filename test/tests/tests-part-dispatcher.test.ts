// Starts hive: test, dispatcher
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { HERE, WAITS, cardAt, hiveTest, logOf, startDispatcher, test, uses } from "../dispatching.ts";
import { setEnv } from "../fake-claude.ts";
import { DISPATCHED } from "../fake-machines.ts";
import { HEADING, lists, prints } from "../last-part.ts";
import "../leftovers.ts";

lists(DISPATCHED);
prints(DISPATCHED);

/** Tests that print which shard they are and report one test that passed, and one that failed too when their shard is in the file "fails" of the checkout. */
const SHARD_FAILS = `n=\${TEST_SHARD%/*}
echo "printed by shard $n"
echo passed >> "$HIVE_TESTS_REPORT"
case " $(cat fails) " in *" $TEST_SHARD "*) printf "failed test %s\\n  test/%s.test.ts:1\\n  no\\n" "$n" "$n" >> "$HIVE_TESTS_REPORT"; exit 1 ;; esac`;

/** Each row is which of the 2 shards fail, and whether an agent runs them. */
const SHARDED: [what: string, fails: string[], forAgent: boolean][] = [
  ["both pass", [], false],
  ["shard 2 fails", ["2/2"], false],
  ["both fail", ["1/2", "2/2"], false],
  ["both pass, for an agent", [], true],
  ["shard 2 fails, for an agent", ["2/2"], true],
  ["both fail, for an agent", ["1/2", "2/2"], true],
];

for (const [what, fails, forAgent] of SHARDED) {
  test(`with test-shards: 2 through a dispatcher, when ${what}, hive test passes only when each shard did, prints each shard's output in turn, then the tests that failed in every shard, and logs the sum of their tests`, async (t) => {
    await startDispatcher(t, SHARD_FAILS);
    const { repo, folder } = cardAt(t, "a", 2);
    writeFileSync(path.join(folder, "fails"), fails.join(" "));
    setEnv(t, "HIVE_FOR_AGENT", forAgent ? "yes" : undefined);
    const { status, stdout, stderr } = hiveTest(folder);
    const code = fails.length === 0 ? 0 : 1;
    assert.equal(status, code, stdout + stderr);
    const part = fails.length === 0 ? "" : `${HEADING}${fails.map((shard) => shard.split("/")[0]).map((n) => `  test ${n}\n    test/${n}.test.ts:1\n    no\n`).join("")}`;
    assert.equal(stdout.replaceAll(WAITS, ""), `Shard 1 of 2:\n${HERE}printed by shard 1\nShard 2 of 2:\n${HERE}printed by shard 2\n${part}`);
    const ended = (n: number) => `Shard ${n} of 2 ${fails.includes(`${n}/2`) ? "failed" : "passed"} on this Mac.\n`;
    assert.equal(stderr, `The tests run as 2 shards, as the repo's hive.yaml says, and what they print shows once all have ended.\n${ended(1)}${ended(2)}`);
    assert.deepEqual(logOf(repo).map(({ event, tests }) => [event, tests]), [["started", undefined], [code === 0 ? "passed" : "failed", 2 + fails.length]]);
    assert.deepEqual(uses().map(({ tests }) => tests), [1, 1].map((one, i) => one + (fails.includes(`${i + 1}/2`) ? 1 : 0)));
  });
}
