// Starts hive: none
// The On / Off pair on each card of the Machines tab, which switches a machine
// off or on for test runs through turn.ts while a dispatcher runs.

import assert from "node:assert/strict";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

/** A machine as the Tests section shares it. `isOff` is there only while a dispatcher runs. */
const row = (name: string, state: string, more: object = {}) => ({ name, state, text: state === "busy" ? "a-card · build" : state, more: null, since: null, id: null, tests: null, ...more });

/** The Machines tab over `machines`, as the Tests section last shared them, and what it draws, by id. */
async function tab(machines: object[]) {
  fakeHerdr();
  newWorld({ kept: { "hive-machines": machines } });
  const { MachinesView }: any = await import("../../herdr/mods/hive/machines.js");
  const view = new MachinesView(context());
  return () => drawn(view.draw(THEME, false, 1000)).ids;
}

/** How the On and the Off of a card are drawn: `selected` for the lit one, or undefined when there is no pair. */
const pairOf = (ids: Map<string, any>, card: string) => ["on", "off"].map((which) => ids.get(`${card}-${which}`)?.fill);

/** Each row is the machines, a card, and how its On and Off are drawn. */
const PAIRS: [what: string, machines: object[], card: string, pair: (string | undefined)[]][] = [
  ["this Mac is on, while a dispatcher runs", [row("this Mac", "idle", { isOff: false })], "machines-This Mac", ["selected", "raised"]],
  ["another machine is switched off and idle", [row("this Mac", "idle", { isOff: false }), row("mini", "off", { isOff: true })], "machines-mini", ["raised", "selected"]],
  ["another machine is switched off and still runs a run that it had", [row("this Mac", "idle", { isOff: false }), row("mini", "busy", { isOff: true })], "machines-mini", ["raised", "selected"]],
  ["this Mac is on, with no dispatcher running", [row("this Mac", "idle")], "machines-This Mac", [undefined, undefined]],
];
for (const [what, machines, card, pair] of PAIRS) {
  test(`when ${what}, the card's On / Off pair is ${pair[0] === undefined ? "not there" : `drawn with ${pair[0] === "selected" ? "On" : "Off"} lit`}`, async () => {
    const ids = (await tab(machines))();
    assert.ok(ids.has(card), card);
    assert.deepEqual(pairOf(ids, card), pair);
  });
}

/** The turn.ts that the tab has run, as their arguments. */
const turns = () => world.asked.filter(([, [script]]: [string, string[]]) => script!.endsWith("/turn.ts")).map(([command, args]: [string, string[]]) => [command, ...args]);

test("a click on Off runs turn.ts for that machine, the pair is dimmed and takes no click until it ends, and why it failed is said on the card in red", async () => {
  const draw = await tab([row("this Mac", "idle", { isOff: false }), row("you@mini", "idle", { isOff: false })]);
  const card = "machines-you@mini";
  draw().get(`${card}-on`).click({}, context());
  assert.deepEqual(turns(), [], "the one that is lit does nothing");

  draw().get(`${card}-off`).click({}, context());
  assert.deepEqual(turns(), [["node", "/home/herdr/mods/hive/turn.ts", "off", "you@mini"]]);
  assert.equal(draw().get(`${card}-turn`).alpha, 0.45, "the design's opacity-waiting");
  draw().get(`${card}-off`).click({}, context());
  draw().get(`${card}-on`).click({}, context());
  assert.equal(turns().length, 1, "no second click counts while one is under way");

  const why = "The dispatcher has no machine called you@mini. It has: this Mac.";
  const at = world.asked.findIndex(([, [script]]: [string, string[]]) => script!.endsWith("/turn.ts"));
  world.reads[at]({ code: 1, stdout: "", stderr: `${why}\n` });
  await new Promise(setImmediate);
  const ids = draw();
  assert.equal(ids.get(`${card}-turn`).alpha, 1);
  assert.deepEqual(drawn(ids.get(`${card}-why`)).texts.map(({ text, color }) => [text, color]), [[why, "ansi1"]]);

  ids.get(`${card}-off`).click({}, context());
  assert.equal(draw().get(`${card}-why`), undefined, "a new click clears why the last one failed");
  world.reads[world.asked.length - 1]({ code: 0, stdout: "you@mini is switched off for test runs.\n", stderr: "" });
  await new Promise(setImmediate);
  assert.deepEqual([draw().get(`${card}-why`), pairOf(draw(), card)], [undefined, ["selected", "raised"]], "it shows the new state at the next read of the Tests section, not before");
});
