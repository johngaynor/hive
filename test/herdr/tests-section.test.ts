import assert from "node:assert/strict";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const row = (name: string, state: string, text: string, more: object = {}) => ({ name, state, text, more: null, since: null, tests: null, ...more });
const says = (data: unknown) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
const FAILS = { code: 1, stdout: "", stderr: "" };

/** The section, as it is when Herdr starts. `answer` ends what it has run of a script, `tick` is its timer for that script, and `words` is what it draws. */
async function section() {
  fakeHerdr();
  newWorld();
  (globalThis as any).window = { paint_path: () => ({ size_full: () => ({ kids: [] }) }) }; // Herdr's own.
  const panel: any = await import("../../herdr/mods/hive/tests.js"); // TypeScript takes it for tests.ts, which is beside it.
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

test("the Tests section has the dispatcher's machines though SSH reads none, and this Mac alone, with how to have others, once the dispatcher has ended", async () => {
  const { panel, answer, tick, words } = await section();
  const line = {
    dispatcher: true, waiting: 1,
    rows: [row("this Mac", "busy", "a-card · build", { tests: { ended: 2, failed: 0, all: 9 } }), row("you@mini", "unreachable", "unreachable", { more: "can't run the tests: it has gone" })],
  };
  await answer("tests.ts", says(line));
  await answer("macs.ts", FAILS);
  assert.deepEqual(words(), ["Tests", "1 of 2 busy, 1 in queue", "this Mac", "a-card · build", "", "2 of 9", "mini", "unreachable", "", ""]);
  assert.deepEqual(panel.machines().map(({ name, state }: any) => [name, state]), [["this Mac", "busy"], ["you@mini", "unreachable"]]);
  assert.deepEqual(panel.otherNames(), ["you@mini"], "the Machines tab reads it");
  assert.equal(panel.waiting(), 1, "the line under the word reads how many wait");

  // The same again shares nothing again, since that would draw all of Herdr again.
  tick("tests.ts");
  const before = world.sets.length;
  await answer("tests.ts", says(line));
  assert.deepEqual(world.sets.slice(before), []);

  tick("macs.ts");
  await answer("macs.ts", says([{ name: "you@mini", reading: { cpu: 5, memory: 40, pressure: null } }]));
  assert.equal(panel.readings()["you@mini"].now.cpu, 5);

  tick("tests.ts");
  await answer("tests.ts", says({ problem: "The dispatcher gave no answer in 5 seconds." }));
  assert.deepEqual(words(), ["Tests", "", "The dispatcher gave no answer in 5 seconds."]);
  assert.equal(panel.waiting(), 0, "none waits while the dispatcher can't say");

  const HOW = "Run hive dispatcher here and hive worker on other machines, and they show here.";
  // One that is switched off is so for the Machines section, the tab and the bar too, and whether it is off and its tier go on to them, for the tab's switch and tag.
  for (const [state, text, heading, isOff, tier] of [["idle", "idle", "0 of 1 busy, 0 in queue", undefined, undefined], ["busy", "a-card · build", "1 of 1 busy, 0 in queue", true, 2], ["off", "off", "0 of 1 busy, 0 in queue", true, 1]] as const) {
    tick("tests.ts");
    await answer("tests.ts", says({ dispatcher: false, waiting: 0, rows: [row("this Mac", state, text, isOff === undefined ? {} : { isOff, tier })] }));
    assert.deepEqual(words(), ["Tests", heading, "this Mac", text, "", "", HOW]);
    assert.deepEqual(panel.machines().map(({ name, state, isOff, tier }: any) => [name, state, isOff, tier]), [["this Mac", state, isOff, tier]]);
    assert.deepEqual(panel.otherNames(), []);
  }
});

test("a name that this computer gets, changes or loses shows at the next look in Tests, Machines and the Machines tab, also while there are no rows, and its cell keeps its readings and agents", async () => {
  const { answer, tick, words } = await section();
  const { MachinesGrid } = await import("../../herdr/mods/hive/grid.js");
  const { MachinesView } = await import("../../herdr/mods/hive/machines.js");
  const [grid, tab]: any[] = [new MachinesGrid(context()), new MachinesView(context())];
  await answer("reading.ts", says({ cpu: 7, memory: 40, pressure: null }));
  const textsOf = (tree: unknown) => drawn(tree).texts.map(({ text }) => text);
  /** The name, CPU figure and memory of the first cell of Machines, with what hovering it says, and the name on the first card of the tab, with what it says of this computer. */
  const shows = () => {
    const cell = drawn(grid.draw(THEME, false, 320)).ids.get("machine-0");
    const { ids } = drawn(tab.draw(THEME, false, 1000));
    const [name, about] = ["-name", "-about"].map((end) => textsOf(ids.get([...ids.keys()].find((id) => String(id).endsWith(end))!))[0]);
    return [...textsOf(cell), cell.tip, name, about];
  };

  const PROBLEM = "The dispatcher gave no answer in 5 seconds.";
  const alone = (name: string) => ({ dispatcher: false, waiting: 0, rows: [row(name, "idle", "idle")] });
  const both = (name: string) => ({ dispatcher: true, waiting: 0, rows: [row(name, "idle", "idle"), row("mini", "idle", "idle")] });
  /** Each row is what tests.ts says, the name in the sidebar and on the tab's card, and whether Tests has rows. Each comes after the one before it. */
  const LOOKS: [said: { name: string | null }, name: string, card: string, hasRows: boolean][] = [
    [{ name: null, problem: PROBLEM } as { name: null }, "this Mac", "This Mac", false],
    [{ name: "studio", problem: PROBLEM } as { name: string }, "studio", "studio", false],
    [{ name: null, ...alone("this Mac") }, "this Mac", "This Mac", true],
    [{ name: "studio", ...alone("studio") }, "studio", "studio", true],
    [{ name: "john-ms-m5m", ...both("john-ms-m5m") }, "john-ms-m5m", "john-ms-m5m", true],
    [{ name: "studio", problem: PROBLEM } as { name: string }, "studio", "studio", false],
    [{ name: null, problem: PROBLEM } as { name: null }, "this Mac", "This Mac", false],
  ];
  for (const [i, [said, name, card, hasRows]] of LOOKS.entries()) {
    world.kept["hive-seen"] = { cards: [{ name: "a-card", status: "Working", text: `build, running the tests on ${name}` }] };
    if (i > 0) tick("tests.ts");
    await answer("tests.ts", says(said));
    assert.equal(words()[2], hasRows ? name : PROBLEM);
    assert.deepEqual(shows(), [name, "7%", "40%", "1 agent", card, "1 agent working · running tests"]);
  }

  tick("tests.ts");
  await answer("tests.ts", says({ name: "studio", problem: PROBLEM }));
  tick("tests.ts");
  await answer("tests.ts", FAILS);
  assert.equal(shows()[0], "studio", "a look that failed as a whole says nothing of the name");
});
