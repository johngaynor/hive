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
const { IssuesSection } = await import("../../herdr/mods/hive/issues-section.js");
const { Settings } = await import("../../herdr/mods/hive/settings.js");
const { SpaceView }: any = await import("../../herdr/mods/hive/space.js"); // TypeScript takes it for space.ts, which is beside it.
const { GROUPS } = await import("../../herdr/mods/hive/samples.js");

// Each group is a check of its own in test/herdr/mod-check.test.ts, so a group added to samples.js is counted here too.
for (const [name, draw] of Object.entries(GROUPS) as [string, (t: object, sections: object) => unknown[]][]) {
  test(`the check of the samples' group ${name} draws at most ${LIMIT} builder calls`, (t) => {
    newWorld();
    const sections = { agents: new AgentsSection(context()), issues: new IssuesSection(context()), settings: new Settings(context()), spaceView: new SpaceView(context()) };
    newWorld(); // What the sections made in main.js's init isn't drawn by the check's render.
    draw(THEME, sections);
    const { calls, elements } = world;
    t.diagnostic(`${name}: ${calls} builder calls in ${elements} elements`);
    assert.ok(calls <= LIMIT, `${name} draws ${calls} builder calls in ${elements} elements, ${calls - LIMIT} over the ${LIMIT} that one check may draw`);
    assert.ok(calls > 0, `${name} draws nothing`);
  });
}
