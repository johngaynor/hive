// Starts hive: test
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { lineNow } from "../../herdr/mods/hive/tests.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { startTest, uses } from "../dispatching.ts";
import type { Started } from "../dispatching.ts";
import { TAKES_AREAS, commands, fakeGh, letTestsRun, setEnv, until } from "../fake-claude.ts";
import "../leftovers.ts";

/** Each row is what ~/.hive/name has, or null when it isn't there, and the name that the panel then gets, with the one on the row. */
const NAMES: [text: string | null, name: string | null, onRow: string][] = [
  [null, null, "this Mac"],
  ["john-ms-m5m\n", "john-ms-m5m", "john-ms-m5m"],
  ["john ms\n", null, "this Mac"],
];
for (const [text, name, onRow] of NAMES) {
  test(`with no dispatcher, the panel gets ${onRow} on the row of this computer when ~/.hive/name ${text === null ? "isn't there" : `has ${JSON.stringify(text)}`}`, (t) => {
    const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-home-")));
    t.after(() => rmSync(home, { recursive: true }));
    mkdirSync(path.join(home, ".hive"));
    if (text !== null) writeFileSync(path.join(home, ".hive/name"), text);
    const said = JSON.parse(execFileSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/tests.ts")], { env: { ...process.env, HOME: home }, encoding: "utf8" }));
    assert.deepEqual(said, { name, waiting: 0, testing: [], rows: [{ name: onRow, state: "idle", text: "idle", more: null, since: null, tests: null, isRented: false }], dispatcher: false });
  });
}

test("with no dispatcher, the panel has this computer alone, in use while tests run here, the watch lists no machine, and runs of some areas go at once", async (t) => {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-home-")));
  t.after(() => rmSync(home, { recursive: true }));
  letTestsRun(home);
  setEnv(t, "HOME", home);
  commands(t, { just: `${TAKES_AREAS}touch began; until [ -e go ]; do sleep 0.05; done` });
  fakeGh(t);
  const began = ({ checkout }: Started) => existsSync(path.join(checkout, "began"));
  const goOn = ({ checkout }: Started) => writeFileSync(path.join(checkout, "go"), "");
  const here = async () => {
    const { waiting, rows } = await lineNow();
    assert.deepEqual([waiting, rows.map(({ name }) => name)], [0, ["this Mac"]]);
    return rows[0]!;
  };
  const idle = await here();
  assert.deepEqual([idle.state, idle.since], ["idle", null]);

  const first = startTest(t, undefined, "x");
  await until("this computer is in use by the first", async () => (await here()).more === `${path.basename(first.checkout)}, in ${first.checkout}`); // It is in use a moment before it says by which.
  const { state, text, since, ...others } = await here();
  assert.deepEqual([state, text], ["busy", path.basename(first.checkout)]);
  assert.ok(!("run" in others), "the run has no number, since no dispatcher has it");
  assert.ok(since! > Date.now() - 60_000);
  await until("the first runs", () => began(first));
  assert.deepEqual(await pass(newWatch(first.checkout)), []);
  const second = startTest(t, undefined, "x");
  await until("the second runs, and doesn't wait", () => began(second));
  const bothRan = Date.now();
  goOn(first);
  assert.equal(await first.ended, 0);
  await until("this computer is in use by the second", async () => (await here()).more === `${path.basename(second.checkout)}, in ${second.checkout}`);
  const then = await here();
  assert.ok(then.state === "busy" && then.since! <= bothRan, "since it began, and not since the first ended");
  goOn(second);
  assert.equal(await second.ended, 0);
  assert.equal((await here()).state, "idle");
  assert.deepEqual(uses().map(({ waited }) => waited), [0, 0]);
});
