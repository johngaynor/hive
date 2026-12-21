// Starts hive: none
// The tier tag on each card of the Machines tab, first in its tags row, while a
// dispatcher runs.

import assert from "node:assert/strict";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read as drawn } from "../fake-herdr.ts";

/** A machine as the Tests section shares it. `isOff` and `tier` are there only while a dispatcher runs. */
const row = (name: string, state: string, more: object = {}) => ({ name, state, text: state === "busy" ? "a-card · build" : state, more: null, since: null, id: null, tests: null, ...more });

/** What the Machines tab draws over `machines`, as the Tests section last shared them, by id. */
async function drawnOver(machines: object[]) {
  fakeHerdr();
  (globalThis as any).window = { paint_path: () => ({ size_full: () => ({ kids: [] }) }) }; // Herdr's own, for the light of one that is unreachable.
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
