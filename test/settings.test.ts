import assert from "node:assert/strict";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read, world } from "./fake-herdr.ts";

async function load() {
  fakeHerdr();
  return (await import("../herdr/mods/hive/settings.js")).Settings;
}

const OK = (key: string, name: string) => ({ code: 0, stdout: JSON.stringify({ team: { key, name } }), stderr: "" });

/** Each row is what Linear answers to the first key, what is drawn then, the colour it is in, and whether the team is kept. */
const ANSWERS: [what: string, answer: object, said: string, color: string, kept: object | null][] = [
  ["a team", OK("LAB", "Lab"), "This space's team is Lab (LAB).", "muted", { s1: "LAB" }],
  ["no team", { code: 0, stdout: JSON.stringify({ team: null }), stderr: "" }, "Linear has no team with the key LAB.", "ansi1", null],
  ["no key for Linear", { code: 1, stdout: "", stderr: "Error: LINEAR_API_KEY isn't set\n" }, "LINEAR_API_KEY isn't set", "ansi1", null],
];
for (const [what, answer, said, color, kept] of ANSWERS) {
  test(`Set answers when Linear gives ${what}, is no longer dimmed, and sets a second key`, async () => {
    newWorld();
    const Settings = await load();
    const settings = new Settings();
    const shows = () => {
      const { texts, ids } = read(settings.draw(THEME));
      return { texts, opacity: ids.get("settings-set").alpha };
    };

    settings.box.set_value("lab");
    const click = context();
    settings.save(click);
    click.open = false; // The call has returned, as it does before Linear answers.
    assert.equal(shows().opacity, 0.5, "Set is dimmed while Linear is asked");
    assert.ok(shows().texts.some(({ text }) => text === "Asking Linear for the team LAB…"));

    world.reads.shift()(answer);
    await Promise.all(click.spawned);
    const after = shows();
    assert.deepEqual(after.texts.filter(({ text }) => text === said), [{ text: said, color }]);
    assert.ok(!after.texts.some(({ text }) => text.includes("no longer valid")));
    assert.equal(after.opacity, 1, "Set is no longer dimmed");
    assert.ok(click.later.notified > 0, "the dialog is drawn again once the answer is in");
    assert.deepEqual(world.sets, kept === null ? [] : [["hive-teams", kept]]);

    settings.box.set_value("ops");
    const again = context();
    settings.save(again);
    again.open = false;
    world.reads.shift()(OK("OPS", "Ops"));
    await Promise.all(again.spawned);
    const second = shows();
    assert.ok(second.texts.some(({ text, color }) => text === "This space's team is Ops (OPS)." && color === "muted"));
    assert.equal(second.opacity, 1);
    assert.deepEqual(world.kept["hive-teams"], { ...(kept ?? {}), s1: "OPS" });
  });
}
