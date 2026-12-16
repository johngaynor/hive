import assert from "node:assert/strict";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { lineNow } from "../herdr/mods/hive/tests.ts";
import { newWatch, pass } from "../src/watch.ts";
import { startTest, uses } from "./dispatching.ts";
import type { Started } from "./dispatching.ts";
import { commands, fakeGh, setEnv, until } from "./fake-claude.ts";
import "./leftovers.ts";

test("with no dispatcher, the panel has this computer alone, in use while tests run here, the watch lists no machine, and the runs go at once", async (t) => {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-home-")));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  commands(t, { just: "touch began; until [ -e go ]; do sleep 0.05; done" });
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

  const first = startTest(t);
  await until("this computer is in use", async () => (await here()).state === "busy");
  const { text, more, since } = await here();
  assert.deepEqual([text, more], [path.basename(first.checkout), `${path.basename(first.checkout)}, in ${first.checkout}`]);
  assert.ok(since! > Date.now() - 60_000);
  await until("the first runs", () => began(first));
  assert.deepEqual(await pass(newWatch(first.checkout)), []);
  const second = startTest(t);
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
