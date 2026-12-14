import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { PICTURE, PIECES, piecesOf, scaleFor } from "../herdr/mods/hive/pieces.js";

const GIFS = path.join(import.meta.dirname, "../herdr/mods/hive/pixel");

const STANDS: [what: string, states: string[], pieces: string[]][] = [
  ["sleeps before the machines have been asked", [], ["asleep"]],
  ["sleeps while no machine runs tests", ["idle", "idle", "idle", "idle"], ["asleep"]],
  ["shows a mini that can't be reached while it sleeps", ["idle", "idle", "unreachable", "idle"], ["asleep", "down-2"]],
  ["is awake while this computer runs tests", ["busy", "idle", "idle", "idle"], ["awake", "glow", "around"]],
  ["has bees fly to each mini that runs tests", ["idle", "busy", "idle", "busy"], ["awake", "glow", "path-1", "path-3", "around", "bees-1", "bees-3"]],
  ["has no bees fly to a mini that can't be reached", ["busy", "busy", "unreachable", "idle"], ["awake", "glow", "path-1", "down-2", "around", "bees-1"]],
  ["is awake for a fourth mini, which it has no place for", ["idle", "idle", "idle", "idle", "busy"], ["awake", "glow", "around"]],
];
for (const [what, states, pieces] of STANDS) {
  test(`the pixel hive ${what}`, () => assert.deepEqual(piecesOf(states.map((state) => ({ state }))), pieces));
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
