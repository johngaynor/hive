import assert from "node:assert/strict";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "./fake-herdr.ts";

const row = (name: string, state: string, text: string, more: object = {}) => ({ name, state, text, more: null, since: null, tests: null, ...more });
const says = (data: unknown) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
const FAILS = { code: 1, stdout: "", stderr: "" };

/** The section, as it is when Herdr starts. `answer` ends what it has run of a script, `tick` is its timer for that script, and `words` is what it draws. */
async function section() {
  fakeHerdr();
  newWorld();
  (globalThis as any).window = { paint_path: () => ({ size_full: () => ({ kids: [] }) }) }; // Herdr's own.
  const panel: any = await import("../herdr/mods/hive/tests.js"); // TypeScript takes it for tests.ts, which is beside it.
  const start = context();
  const view = new panel.TestsSection(start);
  const done = new Set<number>();
  const answer = async (script: string, said: object) => {
    const open = world.asked.flatMap(([, [file]]: [string, string[]], i: number) => (file!.endsWith(`/${script}`) && !done.has(i) ? [i] : []));
    assert.equal(open.length, 1, `one ${script} runs`);
    done.add(open[0]);
    world.reads[open[0]](said);
    await new Promise(setImmediate);
  };
  const tick = (script: string) => start.timers[script === "tests.ts" ? 0 : 1]!.tick(context());
  return { panel, answer, tick, words: () => drawn(view.draw(THEME, false)).texts.map(({ text }) => text) };
}

test("the Tests section has the dispatcher's machines though SSH reads none, and those that HIVE_TESTS_ON names once the dispatcher has ended", async () => {
  const { panel, answer, tick, words } = await section();
  const line = {
    dispatcher: true, waiting: 1,
    rows: [row("this Mac", "busy", "a-card · build", { tests: { ended: 2, failed: 0, all: 9 }, worker: true }), row("you@mini", "unreachable", "unreachable", { more: "can't run the tests: it has gone", worker: true })],
  };
  await answer("tests.ts", says(line));
  await answer("macs.ts", FAILS);
  await answer("tests.ts", says(line));
  assert.deepEqual(words(), ["Tests", "1 of 2 busy, 1 in queue", "this Mac", "a-card · build", "", "2 of 9", "mini", "unreachable", "", ""]);
  assert.deepEqual(panel.machines().map(({ name, state, worker }: any) => [name, state, worker]), [["this Mac", "busy", true], ["you@mini", "unreachable", true]]);
  assert.deepEqual(panel.otherNames(), ["you@mini"], "the Machines tab reads it, with no setting that names it");

  tick("macs.ts");
  await answer("macs.ts", says({ workers: [{ name: "you@mini", reading: { cpu: 5, memory: 40, pressure: null } }] }));
  assert.equal(panel.readings()["you@mini"].now.cpu, 5);
  const given = () => JSON.parse(world.asked.at(-1)[1][1]);
  assert.deepEqual(given(), [], "no worker passes for a machine that HIVE_TESTS_ON names");

  await answer("tests.ts", says({ problem: "The dispatcher gave no answer in 5 seconds." }));
  assert.deepEqual(words(), ["Tests", "", "The dispatcher gave no answer in 5 seconds."]);

  tick("macs.ts");
  await answer("macs.ts", says([{ name: "studio", state: "idle", text: "idle", reading: null }]));
  assert.deepEqual(given().map(({ name }: any) => name), ["studio"]);
  await answer("tests.ts", says({ dispatcher: false, waiting: 0, rows: [row("this Mac", "idle", "idle"), row("studio", "idle", "idle")] }));
  assert.deepEqual(words().slice(0, 4), ["Tests", "0 of 2 busy, 0 in queue", "this Mac", "idle"]);
  assert.deepEqual(panel.otherNames(), ["studio"]);
});
