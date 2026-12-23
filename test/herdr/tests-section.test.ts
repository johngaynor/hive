import assert from "node:assert/strict";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const row = (name: string, state: string, text: string, more: object = {}) => ({ name, state, text, more: null, since: null, tests: null, ...more });
const says = (data: unknown) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
const FAILS = { code: 1, stdout: "", stderr: "" };

/** The section, as it is when Herdr starts, as `view`. `answer` ends what has been run of a script, `timers` are the section's, `tick` has each of them tick, and `words` is what it draws. */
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
  const tick = () => start.timers.forEach(({ tick }: any) => tick(context()));
  return { panel, view, answer, tick, timers: start.timers, words: () => drawn(view.draw(THEME, false)).texts.map(({ text }) => text) };
}

test("the Tests section has the dispatcher's machines and never asks how busy they are, and has this Mac alone, with how to have others, once the dispatcher has ended", async () => {
  const { panel, answer, tick, timers, words } = await section();
  const scripts = () => world.asked.map(([, [file]]: [string, string[]]) => file!.split("/").at(-1));
  assert.deepEqual([timers.map(({ ms }: any) => ms), scripts()], [[2000], ["tests.ts"]], "it reads only tests.ts");
  const line = {
    dispatcher: true, waiting: 1,
    rows: [row("this Mac", "busy", "a-card · build", { tests: { ended: 2, failed: 0, all: 9 }, isRented: false }), row("you@mini", "unreachable", "unreachable", { more: "can't run the tests: it has gone", isRented: true })],
  };
  await answer("tests.ts", says(line));
  assert.deepEqual(panel.machines().map(({ isRented }: any) => isRented), [false, true], "the hive scene and Needs you read it");
  assert.deepEqual(words(), ["Tests", "1 of 2 busy, 1 in queue", "this Mac", "a-card · build", "", "2 of 9", "mini", "unreachable", "", ""]);
  assert.deepEqual(panel.machines().map(({ name, state }: any) => [name, state]), [["this Mac", "busy"], ["you@mini", "unreachable"]]);
  assert.deepEqual(panel.otherNames(), ["you@mini"], "the Machines tab reads it");
  assert.equal(panel.waiting(), 1, "the line under the word reads how many wait");

  // The same again shares nothing again, since that would draw all of Herdr again.
  tick();
  const before = world.sets.length;
  await answer("tests.ts", says(line));
  assert.deepEqual(world.sets.slice(before), []);
  assert.deepEqual(scripts(), ["tests.ts", "tests.ts"], "nor does a tick read anything else");

  // The bar asks how busy they are, and tests.js keeps what they gave.
  const asking = panel.askMacs();
  await answer("macs.ts", says([{ name: "you@mini", reading: { cpu: 5, memory: 40, pressure: null } }]));
  await asking;
  assert.equal(panel.readings()["you@mini"].now.cpu, 5);

  tick();
  await answer("tests.ts", says({ problem: "The dispatcher gave no answer in 5 seconds." }));
  assert.deepEqual(words(), ["Tests", "", "The dispatcher gave no answer in 5 seconds."]);
  assert.equal(panel.waiting(), 0, "none waits while the dispatcher can't say");

  const HOW = "Run hive dispatcher here and hive worker on other machines, and they show here.";
  // One that is switched off and has no run has no row here. The Machines tab and the bar still get it, with whether it is off and its tier, for the tab's switch and tag.
  for (const [state, text, shown, isOff, tier] of [["idle", "idle", ["0 of 1 busy, 0 in queue", "this Mac", "idle", "", ""], undefined, undefined], ["busy", "a-card · build", ["1 of 1 busy, 0 in queue", "this Mac", "a-card · build", "", ""], true, 2], ["off", "off", [""], true, 1]] as const) {
    tick();
    await answer("tests.ts", says({ dispatcher: false, waiting: 0, rows: [row("this Mac", state, text, isOff === undefined ? {} : { isOff, tier })] }));
    assert.deepEqual(words(), ["Tests", ...shown, HOW]);
    assert.deepEqual(panel.machines().map(({ name, state, isOff, tier }: any) => [name, state, isOff, tier]), [["this Mac", state, isOff, tier]]);
    assert.ok(!("isRented" in panel.machines()[0]), "a dispatcher of an older hive doesn't say which are rented");
    assert.deepEqual(panel.otherNames(), []);
  }
});

test("a machine that is switched off has no row, no light and no part in the count or the width of the names, once it has no run, and the other parts of Herdr still get it", async () => {
  const { panel, view, answer, tick, words } = await section();
  const OFF = "a-long-name"; // The longest name, and short enough that its column would be under the most that one can be.
  const busy = (name: string, more: object = {}) => row(name, "busy", "a-card · build", more);
  const off = (name: string) => row(name, "off", "off", { more: "switched off for test runs", isOff: true });
  const others = [busy("this Mac"), busy("m1"), busy("m2"), busy("m3"), row("m4", "idle", "idle")];
  /** The machines that have a row, and those that have a light in the narrow sidebar. */
  const shown = () => ([["machine-", false], ["light-", true]] as const).map(([start, narrow]) => [...drawn(view.draw(THEME, narrow)).ids.keys()].filter((id) => String(id).startsWith(start)).map((id) => id.slice(start.length)));
  /** How wide the column of names is, in each row. */
  const widths = () => [...drawn(view.draw(THEME, false)).ids].filter(([id]) => String(id).startsWith("machine-")).map(([, el]) => el.kids[0].kids[1].wide);

  await answer("tests.ts", says({ dispatcher: true, waiting: 0, rows: [...others, busy("mini-5", { isOff: true }), off(OFF)] }));
  const names = ["this Mac", "m1", "m2", "m3", "m4"];
  assert.deepEqual(shown(), [[...names, "mini-5"], [...names, "mini-5"]], "one that still has a run is shown");
  assert.equal(words()[1], "5 of 6 busy, 0 in queue");
  assert.deepEqual(widths(), Array(6).fill(6 * "this Mac".length));
  assert.deepEqual(panel.machines().map(({ name }: any) => name), [...names, "mini-5", OFF]);

  tick();
  await answer("tests.ts", says({ dispatcher: true, waiting: 0, rows: [...others, off("mini-5"), off(OFF)] }));
  assert.deepEqual(shown(), [names, names], "it goes when its run ends");
  assert.equal(words()[1], "4 of 5 busy, 0 in queue");
});

/** Each row is the areas and the shard of a busy machine's run, which nothing says when nothing is known of it, what its tooltip has as tests.ts says it, how many of its tests failed, and its tag, or null for none. */
const TAGS: [what: string, of: { areas?: string[]; shard?: string }, more: string, failed: number, tag: string | null][] = [
  ["a shard", { areas: [], shard: "2/4" }, "a-card · build, shard 2 of 4 of all the tests, in /code/a-card", 0, "2/4"],
  ["a shard with tests that failed", { areas: [], shard: "1/4" }, "a-card · build, shard 1 of 4 of all the tests, in /code/a-card", 3, "1/4"],
  ["a run of two areas", { areas: ["tests", "herdr"], shard: "" }, "a-card · build, the areas tests herdr, in /code/a-card", 0, "tests herdr"],
  ["a run of areas that are 12 characters in all", { areas: ["routine", "card"], shard: "" }, "a-card · build, the areas routine card, in /code/a-card", 0, "routine card"],
  ["a run of areas that are more than 12 characters in all", { areas: ["tests", "herdr", "card"], shard: "" }, "a-card · build, the areas tests herdr card, in /code/a-card", 0, "tests herdr…"],
  ["a run of all the tests as one", { areas: [], shard: "" }, "a-card · build, all the tests, in /code/a-card", 0, null],
  ["a run that nothing is known of", {}, "a-card · build, in /code/a-card", 0, null],
];

for (const [what, of, more, failed, tag] of TAGS) {
  test(`the row of ${what} has ${tag === null ? "no tag" : `the tag ${tag}`} after what it does${failed > 0 ? " and before how many failed" : ""}, and hovering it or its light says its tooltip`, async () => {
    const { answer, words, view } = await section();
    await answer("tests.ts", says({ dispatcher: true, waiting: 0, rows: [row("mini", "busy", "a-card · build", { more, tests: { ended: 2, failed, all: 9 }, ...of })] }));
    assert.deepEqual(words(), ["Tests", "1 of 1 busy, 0 in queue", "mini", "a-card · build", ...(tag === null ? [] : [tag]), ...(failed > 0 ? [`${failed} failed`] : []), "", "2 of 9"]);
    const { texts, ids } = drawn(view.draw(THEME, false));
    if (tag !== null) assert.equal(texts.find(({ text }) => text === tag)!.color, "dim", "the tag has the colour of the time");
    assert.equal(ids.get("machine-mini").tip, `mini: ${more}`);
    assert.equal(drawn(view.draw(THEME, true)).ids.get("light-mini").tip, `mini: ${more}`, "the narrow panel's light says the same");
  });
}

test("a name that this computer gets, changes or loses shows at the next look in Tests and the Machines tab, also while there are no rows", async () => {
  const { answer, tick, words } = await section();
  const { MachinesView }: any = await import("../../herdr/mods/hive/machines.js");
  const tab = new MachinesView(context());
  /** The name on the first card of the tab, with what it says of this computer. */
  const shows = () => {
    const { ids } = drawn(tab.draw(THEME, false, 1000));
    return ["-name", "-about"].map((end) => drawn(ids.get([...ids.keys()].find((id) => String(id).endsWith(end))!)).texts[0]!.text);
  };

  const PROBLEM = "The dispatcher gave no answer in 5 seconds.";
  const alone = (name: string) => ({ dispatcher: false, waiting: 0, rows: [row(name, "idle", "idle")] });
  const both = (name: string) => ({ dispatcher: true, waiting: 0, rows: [row(name, "idle", "idle"), row("mini", "idle", "idle")] });
  /** Each row is what tests.ts says, the name in Tests and on the tab's card, and whether Tests has rows. Each comes after the one before it. */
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
    if (i > 0) tick();
    await answer("tests.ts", says(said));
    assert.equal(words()[2], hasRows ? name : PROBLEM);
    assert.deepEqual(shows(), [card, "1 agent working · running tests"]);
  }

  tick();
  await answer("tests.ts", says({ name: "studio", problem: PROBLEM }));
  tick();
  await answer("tests.ts", FAILS);
  assert.equal(shows()[0], "studio", "a look that failed as a whole says nothing of the name");
});
