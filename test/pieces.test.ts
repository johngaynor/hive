import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { PICTURE, PIECES, piecesOf, scaleFor, workingCount } from "../herdr/mods/hive/pieces.js";

const GIFS = path.join(import.meta.dirname, "../herdr/mods/hive/pixel");

const BEES = ["bee-1", "bee-2", "bee-3", "bee-4", "bee-5", "bee-6", "bee-7", "bee-8"];

// The bees around the hive are bee-N, one for each working card. The bees that fly to a mini are bees-N.
const STANDS: [what: string, states: string[], working: number, pieces: string[]][] = [
  ["sleeps before the machines have been asked", [], 0, ["asleep"]],
  ["sleeps while no machine runs tests and no card is working", ["idle", "idle", "idle", "idle"], 0, ["asleep"]],
  ["shows a mini that can't be reached while it sleeps", ["idle", "idle", "unreachable", "idle"], 0, ["asleep", "down-2"]],
  ["is awake with no bee around it while this computer runs tests", ["busy", "idle", "idle", "idle"], 0, ["awake", "glow"]],
  ["has bees fly to each mini that runs tests", ["idle", "busy", "idle", "busy"], 0, ["awake", "glow", "path-1", "path-3", "bees-1", "bees-3"]],
  ["has no bees fly to a mini that can't be reached", ["busy", "busy", "unreachable", "idle"], 0, ["awake", "glow", "path-1", "down-2", "bees-1"]],
  ["is awake for a fourth mini, which it has no place for", ["idle", "idle", "idle", "idle", "busy"], 0, ["awake", "glow"]],
  ["is awake for a working card while no machine runs tests", ["idle", "idle", "idle", "idle"], 1, ["awake", "glow", "bee-1"]],
  ["is awake for a working card before the machines have been asked", [], 3, ["awake", "glow", "bee-1", "bee-2", "bee-3"]],
  ["has one bee around it for each of eight working cards", ["idle", "idle", "idle", "idle"], 8, ["awake", "glow", ...BEES]],
  ["has no more than eight bees around it for eleven working cards", ["busy", "idle", "idle", "idle"], 11, ["awake", "glow", ...BEES]],
  ["has both kinds of bee for working cards and minis that run tests", ["idle", "busy", "idle", "busy"], 2, ["awake", "glow", "path-1", "path-3", "bee-1", "bee-2", "bees-1", "bees-3"]],
  ["shows a mini that can't be reached for a working card while no machine runs tests", ["idle", "idle", "unreachable", "idle"], 2, ["awake", "glow", "down-2", "bee-1", "bee-2"]],
];
for (const [what, states, working, pieces] of STANDS) {
  test(`the pixel hive ${what}`, () => assert.deepEqual(piecesOf(states.map((state) => ({ state })), working), pieces));
}

const ASKING = { status: "Asking", asks: { key: "plan-1" } };
const STUCK = { status: "Stuck", asks: null, resume: { key: "build-1" }, answer: { key: "build-1" } };
/** Each row has what was sent as the views give it: the text by its key, or null for a resume. */
const COUNTS: [what: string, cards: object[], sent: Record<string, string | null>, count: number][] = [
  ["no card", [], {}, 0],
  ["cards that aren't working", ["Stuck", "No PR", "Approve?", "See PR", "On PR", "Finished"].map((status) => ({ status, asks: null })), {}, 0],
  ["each card that is working", [{ status: "Working", asks: null }, { status: "Stuck", asks: null }, { status: "Working", asks: null }], {}, 2],
  ["a card whose answer is on its way, as working", [ASKING, { status: "Asking", asks: { key: "plan-2" } }], { "plan-1": "yes" }, 1],
  ["a stuck card whose resume is on its way, as working", [STUCK, ASKING], { "build-1": null }, 1],
  ["a stuck card whose answer is on its way, as working", [STUCK, ASKING], { "build-1": "Sort by date" }, 1],
];
for (const [what, cards, sent, count] of COUNTS) {
  test(`the pixel hive counts ${what} as ${count} working`, () => assert.equal(workingCount(cards, sent), count));
}

test("each piece of the pixel hive has a GIF that is twice the size of its place and the edge round it, inside the picture", () => {
  assert.deepEqual(readdirSync(GIFS).sort(), Object.keys(PIECES).map((name) => `${name}.gif`).sort());
  for (const [name, [left, top, width, height]] of Object.entries(PIECES) as [string, [number, number, number, number]][]) {
    const gif = readFileSync(path.join(GIFS, `${name}.gif`));
    assert.equal(gif.toString("latin1", 0, 6), "GIF89a");
    assert.deepEqual([gif.readUInt16LE(6), gif.readUInt16LE(8)], [2 * (width + 2), 2 * (height + 2)], name);
    assert.ok(left >= 0 && top >= 0 && left + width <= PICTURE.width && top + height <= PICTURE.height, name);
  }
});

const ROOMS: [width: number, height: number, scale: number][] = [
  [873, 1000, 2],
  [1250, 1400, 3],
  [803, 900, 1.5],
  [640, 900, 1.5],
  [1600, 300, 1],
  [300, 200, 1],
];
for (const [width, height, scale] of ROOMS) {
  test(`the pixel hive is drawn at ${scale} times its size in a room of ${width} by ${height}`, () => assert.equal(scaleFor(width, height), scale));
}
