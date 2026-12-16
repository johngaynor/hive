import assert from "node:assert/strict";
import { test } from "node:test";
import type { Handoff } from "../src/step.ts";
import { lockRun, readRun, saveRun } from "../src/store.ts";
import { newWatch, pass } from "../src/watch.ts";
import { NEXT, chain, folderOf, handoff, idle } from "./fake-watch.ts";

/** Each row is where a card that a merge started had got to when its watch was stopped, and the step that the next watch runs. */
const CARRIED_ON: [handoffs: Handoff[], step: string][] = [
  [[], "plan"],
  [[handoff("plan", "build")], "build"],
];

for (const [handoffs, step] of CARRIED_ON) {
  test(`a card that a merge started, and whose watch was stopped before ${step} was done, is carried on by the next watch`, async (t) => {
    const { checkout, watch, calls, go } = chain(t, [NEXT]);
    const stop = new AbortController();
    watch.on.chained = () => stop.abort();
    await pass(watch, stop.signal);
    await go();
    const folder = folderOf(checkout, "lab-13-next-card");
    saveRun({ ...readRun(folder)!, handoffs });

    await pass(watch, stop.signal);
    await idle(watch);
    assert.equal(calls().length, 0, "a watch that is stopping starts no session");

    const next = newWatch(checkout);
    const [status] = await pass(next);
    await idle(next);
    assert.match(status!.text, new RegExp(`^${step} is running, since \\d\\d:\\d\\d$`));
    assert.equal(status!.needsYou, false);
    assert.deepEqual(calls().map(({ cwd }) => cwd), [folder]);
  });
}

test("a card that a merge started says why its session ended, until another hive has run it", async (t) => {
  const { checkout, watch, calls, go } = chain(t, [NEXT], { claude: [""], code: 1 });
  await go();
  await pass(watch);
  await idle(watch);
  const [crashed] = await pass(watch);
  assert.match(crashed!.text, /^plan stopped: the session ended with no answer/);
  assert.ok(crashed!.needsYou && crashed!.resume);
  await idle(watch);
  assert.equal(calls().length, 1, "it isn't tried again by itself");
  const free = lockRun(folderOf(checkout, "lab-13-next-card"))!;
  await pass(watch);
  free();
  const [status] = await pass(watch);
  await idle(watch);
  assert.match(status!.text, /^plan is running/);
});
