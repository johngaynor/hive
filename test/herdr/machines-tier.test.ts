// Starts hive: none
// The tier tag on each card of the Machines tab, first in its tags row, while a
// dispatcher runs, and over it the light, the name and the line of what the machine
// is doing.

import assert from "node:assert/strict";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read as drawn } from "../fake-herdr.ts";

/** A machine as the Tests section shares it. `isOff` and `tier` are there only while a dispatcher runs. */
const row = (name: string, state: string, more: object = {}) => ({ name, state, text: state === "busy" ? "a-card · build" : state, more: null, since: null, id: null, tests: null, ...more });

/** What the Machines tab draws over `machines`, as the Tests section last shared them, by id. */
async function drawnOver(machines: object[]) {
  fakeHerdr();
  (globalThis as any).window = { paint_path: (_path: object, color: string) => ({ size_full: () => ({ kids: [], painted: color }) }) }; // Herdr's own, for the light of one that is unreachable.
  newWorld({ kept: { "hive-machines": machines } });
  const { MachinesView }: any = await import("../../herdr/mods/hive/machines.js");
  return drawn(new MachinesView(context()).draw(THEME, false, 1000)).ids;
}

const HERE = row("this Mac", "idle", { isOff: false, tier: 1 });

/** Each row is the machines, a card, and the tag that it draws first, or undefined for none. */
const TIERS: [what: string, machines: object[], card: string, tag: string | undefined][] = [
  ["this Mac, with no tier set", [HERE], "machines-This Mac", "tier 1"],
  ["a busy machine", [HERE, row("mini", "busy", { isOff: false, tier: 2 })], "machines-mini", "tier 2"],
  ["a machine that is switched off", [HERE, row("mini", "off", { isOff: true, tier: 3 })], "machines-mini", "tier 3"],
  ["an unreachable machine", [HERE, row("mini", "unreachable", { isOff: false, tier: 2 })], "machines-mini", "tier 2"],
  ["this Mac, with no dispatcher running", [row("this Mac", "idle")], "machines-This Mac", undefined],
];
for (const [what, machines, card, tag] of TIERS) {
  test(`the card of ${what} ${tag === undefined ? "has no tier tag" : `has ${tag} first in its tags`}`, async () => {
    const ids = await drawnOver(machines);
    assert.ok(ids.has(card), card);
    const tier = ids.get(`${card}-tier`);
    assert.deepEqual(tier === undefined ? undefined : drawn(tier).texts.map(({ text }) => text).join(""), tag);
    if (tag !== undefined) assert.equal(ids.get(`${card}-tags`).kids[0].elementId, `${card}-tier`, "it is the first of the tags");
  });
}

/** Each row is a state, more on it, how the light is drawn, as its fill, the colour of its border and that of the diamond in it, each null for none, and the colour of the line of what the machine is doing, or null for the card's own, with its tooltip. */
const LIGHTS: [state: string, more: string | null, light: [fill: string | null, edge: string | null, diamond: string | null], color: string | null, tip: string][] = [
  ["busy", "a-card · build, in /code/a-card", ["accent", null, null], null, "a-card · build, in /code/a-card"],
  ["idle", null, [null, "dim", null], null, "idle"],
  ["unreachable", "can't run the tests: just isn't installed", [null, null, "ansi1"], "ansi1", "can't run the tests: just isn't installed"],
];
for (const [state, more, light, color, tip] of LIGHTS) {
  test(`the card of a machine that is ${state} has its light, its short name with the whole one in the tooltip, and what it is doing${color === null ? "" : " in red"}, with more in the tooltip`, async () => {
    const its = row("you@mini", state, { isOff: false, tier: 1, more });
    const ids = await drawnOver([HERE, its]);
    const card = "machines-you@mini";
    const has = (el: any, name: string) => (el !== undefined && name in el ? el[name] : null); // Any name that isn't there reads as a method of the kit's.
    const [drawnLight] = ids.get(card).kids[0].kids;
    assert.deepEqual([has(drawnLight, "fill"), has(drawnLight, "edge"), has(drawnLight.kids[0], "painted")], light);
    const [name, about] = [ids.get(`${card}-name`), ids.get(`${card}-about`)];
    assert.deepEqual([drawn(name).texts.map(({ text }) => text), has(name, "tip")], [["mini"], "you@mini"]);
    assert.deepEqual([drawn(about).texts.map(({ text }) => text), has(about, "color"), has(about, "tip")], [[its.text], color, tip]);
  });
}
