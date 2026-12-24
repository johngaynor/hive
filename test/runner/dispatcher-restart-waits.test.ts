// Starts hive: dispatcher, worker, test
// The dispatcher is stopped and started again, with runs in its queues and on the
// workers, which wait for it, also as shards.

import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { readTests } from "../../src/runner/tests-report.ts";
import { AGAIN, HERE, LOST, NAMED, RESTARTED, SAYS_SHARD, WAITS, cardAt, countedBefore, dispatcherIn, hasBegun, letEnd, portOf, runsOn, shardsIn, startDispatcher, startTest, startUnfit, statuses, uses } from "../dispatching.ts";
import { remember } from "../leftovers.ts";
import { finish, keepAllBusy, test, until } from "./dispatcher-restart-shared.ts";

/** Tests that note each time that they begin, with what just was given, and then print a number after another, and note that too, until a file lets them end. They fail, with one test reported, or a run would go back from a machine that hasn't shown yet that it can run tests. */
const COUNTS = `n=$(cat name)
echo "$*" >> "$HOME/$n"
i=0
until [ -e "$HOME/go-$n" ]; do i=$((i + 1)); echo "$n $i"; echo "$i" > "$HOME/at.new"; mv "$HOME/at.new" "$HOME/at-$n"; sleep 0.1; done
echo "$n is done"
echo passed >> "$HIVE_TESTS_REPORT"
exit 3`;

/** Each row is how the dispatcher ends. Ctrl-C reaches all that runs in its terminal. */
const ENDS: [how: string, end: (pid: number) => void][] = [
  ["is stopped with Ctrl-C", (pid) => process.kill(-pid, "SIGINT")],
  ["is killed", (pid) => process.kill(pid, "SIGKILL")],
];

for (const [how, end] of ENDS) {
  test(`when the dispatcher ${how} and is started again, each hive test waits and gets all of its output once, of the areas it was given, and the run of another computer goes on there`, async (t) => {
    const { home, process: dispatcher } = await startDispatcher(t, COUNTS);
    const port = portOf(home);
    const { a, b, c, mini } = await keepAllBusy(t, home, port);
    const runs = [a, b, c];
    const at = () => Number(readFileSync(path.join(mini.home, "at-b"), "utf8"));
    await until("b's output shows", () => b.said().includes("b 3\n"));

    remember();
    const ended = once(dispatcher, "exit");
    end(dispatcher.pid!);
    for (const { name, said } of runs) await until(`${name} waits for the dispatcher`, () => said().endsWith(LOST));
    for (const { doing } of runs) assert.equal(doing(), "waiting for the dispatcher");
    assert.deepEqual(runs.map(({ checkout }) => readTests(checkout)?.areas), [["tests", "step"], [], ["queue"]], "or the last run of all the tests would pass for how many a run of some areas has");
    await ended;
    const stopped = at();
    await until("b's tests go on", () => at() > stopped + 5);
    const missed = at();
    assert.ok(!b.said().includes(`b ${missed}\n`));

    await dispatcherIn(home, port);
    for (const { name, said } of runs) await until(`${name} goes on`, () => said().includes(AGAIN));
    await until("b has what it missed", () => b.said().includes(`b ${missed + 5}\n`));
    assert.equal(b.doing(), "running the tests on mini");
    await until("a starts from the beginning", () => a.said().includes(`${RESTARTED}${HERE}`));
    await finish(b, 3, home, mini.home);
    await finish(a, 3, home, mini.home);
    await finish(c, 3, home, mini.home);

    const lines = (text: string) => text.replace(WAITS, "").replace(LOST, "").replace(AGAIN, "").split("\n");
    const count = at();
    assert.deepEqual(lines(b.said()), [...lines(runsOn("mini")).slice(0, -1), ...Array.from({ length: count }, (_, i) => `b ${i + 1}`), "b is done", ""]);
    const [before, after] = a.said().split(RESTARTED) as [string, string];
    for (const part of [before, after]) {
      const numbers = [...part.matchAll(/^a (\d+)$/gm)].map(([, number]) => Number(number));
      assert.deepEqual(numbers, numbers.map((_, i) => i + 1), part);
    }
    assert.ok(after.endsWith("a is done\n"));
    assert.ok(c.said().startsWith(`${WAITS}${LOST}${AGAIN}`), c.said());
    for (const { said } of runs) assert.equal(said().split(LOST).length, 2, "it says so once");

    const given = (name: string) => [home, mini.home].map((one) => path.join(one, name)).flatMap((file) => (existsSync(file) ? readFileSync(file, "utf8").trimEnd().split("\n") : []));
    assert.deepEqual(given("a"), ["test tests step", "test tests step"], "it has its areas again");
    assert.deepEqual(given("b"), ["test"], "its tests began once");
    assert.deepEqual(given("c"), ["test queue"]);
    assert.ok(!existsSync(path.join(home, "b")));
    assert.deepEqual([statuses(home), uses().length], [["failed", "failed", "failed"], 3]);
    await until("nothing of the runs is kept", () => readdirSync(path.join(home, ".hive/dispatcher/runs")).length === 0);
  });
}

test("when the dispatcher is started again, a shard that ran starts again as the same shard, and one that waited keeps its own", async (t) => {
  const { home, process: dispatcher, said } = await startDispatcher(t, `${SAYS_SHARD}\n${NAMED}`);
  const port = portOf(home);
  await startUnfit(t, home, port, said);
  const { folder } = cardAt(t, "a", 2);
  countedBefore(600);
  const run = startTest(t, folder);
  await until("a shard runs, and the other waits", () => hasBegun(home, "a") && statuses(home).length === 2 && statuses(home).includes("waiting"));
  const [ran] = shardsIn(home);
  remember();
  const ended = once(dispatcher, "exit");
  process.kill(-dispatcher.pid!, "SIGINT");
  await ended;
  rmSync(path.join(home, "a"));
  await dispatcherIn(home, port);
  await until("the shard that ran starts again", () => hasBegun(home, "a"));
  letEnd(home, "a");
  assert.equal(await run.ended, 0, run.said());
  // The shard that ran starts again as itself, and the one that waited keeps its own, in whichever order the restarted dispatcher gives them its worker.
  assert.deepEqual(shardsIn(home).sort(), [ran, ran, ran === "1/2" ? "2/2" : "1/2"].sort());
  assert.deepEqual(statuses(home), ["passed", "passed"]);
});
