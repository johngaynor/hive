// Starts hive: none
// Counts what each of Herdr's checks of the mod draws, with the stand-in kit. Herdr
// stops a render after 50 ms, and the workers can't run its check, so this is
// what keeps the samples of one check small enough there.
import assert from "node:assert/strict";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, world } from "../fake-herdr.ts";

/** The most builder calls that one check may draw: about a third of what failed nearly every time. */
const LIMIT = 20_000;

newWorld();
fakeHerdr();
// Herdr's own, which makes an element too, and is counted as one.
(globalThis as any).window = {
  paint_path: () => {
    world.elements++;
    world.calls++;
    return { size_full: () => (world.calls++, { kids: [] }) };
  },
};
const { AgentsSection } = await import("../../herdr/mods/hive/agents.js"); // First, as main.js has it, since it and dashboard.js import each other.
const { Settings } = await import("../../herdr/mods/hive/settings.js");
const mod = "../../herdr/mods/hive";
const files = ["tests", "services", "limits", "grid", "work", "chat", "pixel", "dashboard", "routineview", "services-tab", "runs", "machines", "factories", "views", "bar"];
const drawers = await Promise.all(files.map(async (file) => (await import(`${mod}/${file}.js`)).samples));

/** What each check draws, by its name. */
const CHECKS: Record<string, (t: object) => unknown[]> = {
  all: (t) => [new AgentsSection(context()), ...drawers, new Settings(context())].flatMap((each) => (typeof each === "function" ? each(t) : each.samples(t))),
};

for (const [name, draw] of Object.entries(CHECKS)) {
  test(`the check of ${name} draws at most ${LIMIT} builder calls`, () => {
    newWorld();
    draw(THEME);
    const { calls, elements } = world;
    assert.ok(calls <= LIMIT, `${name} draws ${calls} builder calls in ${elements} elements, ${calls - LIMIT} over the ${LIMIT} that one check may draw`);
  });
}
