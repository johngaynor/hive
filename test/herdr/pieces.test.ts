import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { PICTURE, PIECES, moodCounts, piecesOf, scaleFor, workingCount } from "../../herdr/mods/hive/pieces.js";

const HERDR = path.join(import.meta.dirname, "../../herdr");
const GIFS = path.join(HERDR, "mods/hive/pixel");

/** The names of a mood's bees in the sixteen places. */
const inPlaces = (piece: string) => Array.from({ length: 16 }, (_, i) => `${piece}-${i + 1}`);
const BEES = inPlaces("bee");
const FURIOUS = inPlaces("furious");
const AGITATED = inPlaces("agitated");

// The bees around the hive are furious-N, one for each stuck card, agitated-N, one for each card that asks you, and bee-N, one for each working card, or bee-N-with-M when the card has M subagents open, as `subagents` says of each working card. The bees that fly to a mini are bees-N.
const STANDS: [what: string, states: string[], furious: number, agitated: number, working: number, pieces: string[], subagents?: number[]][] = [
  ["sleeps before the machines have been asked", [], 0, 0, 0, ["asleep"]],
  ["sleeps while no machine runs tests and no card is working, stuck or asking", ["idle", "idle", "idle", "idle"], 0, 0, 0, ["asleep"]],
  ["shows a mini that can't be reached while it sleeps", ["idle", "idle", "unreachable", "idle"], 0, 0, 0, ["asleep", "down-2"]],
  ["is awake with no bee around it while this computer runs tests", ["busy", "idle", "idle", "idle"], 0, 0, 0, ["awake", "glow"]],
  ["has bees fly to each mini that runs tests", ["idle", "busy", "idle", "busy"], 0, 0, 0, ["awake", "glow", "path-1", "path-3", "bees-1", "bees-3"]],
  ["has no bees fly to a mini that can't be reached", ["busy", "busy", "unreachable", "idle"], 0, 0, 0, ["awake", "glow", "path-1", "down-2", "bees-1"]],
  ["is awake for a fourth mini, which it has no place for", ["idle", "idle", "idle", "idle", "busy"], 0, 0, 0, ["awake", "glow"]],
  ["is awake for a working card while no machine runs tests", ["idle", "idle", "idle", "idle"], 0, 0, 1, ["awake", "glow", "bee-1"]],
  ["is awake for a working card before the machines have been asked", [], 0, 0, 3, ["awake", "glow", "bee-1", "bee-2", "bee-3"]],
  ["has one bee around it for each of sixteen working cards", ["idle", "idle", "idle", "idle"], 0, 0, 16, ["awake", "glow", ...BEES]],
  ["has no more than sixteen bees around it for nineteen working cards", ["busy", "idle", "idle", "idle"], 0, 0, 19, ["awake", "glow", ...BEES]],
  ["has both kinds of bee for working cards and minis that run tests", ["idle", "busy", "idle", "busy"], 0, 0, 2, ["awake", "glow", "path-1", "path-3", "bee-1", "bee-2", "bees-1", "bees-3"]],
  ["shows a mini that can't be reached for a working card while no machine runs tests", ["idle", "idle", "unreachable", "idle"], 0, 0, 2, ["awake", "glow", "down-2", "bee-1", "bee-2"]],
  ["is awake for a stuck card while no card is working and no machine runs tests", ["idle", "idle", "idle", "idle"], 1, 0, 0, ["awake", "glow", "furious-1"]],
  ["is awake for a stuck card before the machines have been asked", [], 1, 0, 0, ["awake", "glow", "furious-1"]],
  ["is awake for a card that asks while no card is working or stuck and no machine runs tests", ["idle", "idle", "idle", "idle"], 0, 1, 0, ["awake", "glow", "agitated-1"]],
  ["is awake for a card that asks before the machines have been asked", [], 0, 1, 0, ["awake", "glow", "agitated-1"]],
  ["has the furious bees first, and the working ones in the places after them", ["idle", "idle", "idle", "idle"], 1, 0, 2, ["awake", "glow", "furious-1", "bee-2", "bee-3"]],
  ["has working bees in the places that three furious ones leave", ["idle", "idle", "idle", "idle"], 3, 0, 19, ["awake", "glow", ...FURIOUS.slice(0, 3), ...BEES.slice(3)]],
  ["has no working bee when the stuck cards take every place", ["idle", "idle", "idle", "idle"], 17, 0, 2, ["awake", "glow", ...FURIOUS]],
  ["has the furious bees first, then the agitated ones, then the working ones", ["idle", "idle", "idle", "idle"], 1, 2, 1, ["awake", "glow", "furious-1", "agitated-2", "agitated-3", "bee-4"]],
  ["has working bees in the places that the furious and agitated ones leave", ["idle", "idle", "idle", "idle"], 2, 3, 14, ["awake", "glow", ...FURIOUS.slice(0, 2), ...AGITATED.slice(2, 5), ...BEES.slice(5)]],
  ["has agitated bees in the places that the furious ones leave, and no working bee when that takes every place", ["idle", "idle", "idle", "idle"], 3, 17, 2, ["awake", "glow", ...FURIOUS.slice(0, 3), ...AGITATED.slice(3)]],
  ["has a small bee behind a working card's bee for each open subagent, up to 3", [], 0, 0, 5, ["awake", "glow", "bee-1", "bee-2-with-1", "bee-3-with-2", "bee-4-with-3", "bee-5-with-3"], [0, 1, 2, 3, 5]],
  ["has the small bees behind the working bees alone, in the places after the furious and agitated ones", [], 1, 2, 3, ["awake", "glow", "furious-1", "agitated-2", "agitated-3", "bee-4-with-2", "bee-5", "bee-6-with-1"], [2, 0, 1]],
  ["has the small bees behind the working bees in the places after the eighth too", [], 0, 0, 12, ["awake", "glow", ...BEES.slice(0, 8), "bee-9-with-1", "bee-10-with-2", "bee-11-with-3", "bee-12-with-3"], [0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 5]],
  ["has no small bees for the working cards that have no place", [], 14, 0, 4, ["awake", "glow", ...FURIOUS.slice(0, 14), "bee-15", "bee-16-with-1"], [0, 1, 2, 3]],
];
for (const [what, states, furious, agitated, working, pieces, subagents] of STANDS) {
  test(`the pixel hive ${what}`, () => assert.deepEqual(piecesOf(states.map((state) => ({ state })), { furious, agitated, working, subagents }), pieces));
}

const ASKING = { status: "Asking", asks: { key: "plan-1" } };
const APPROVE = { status: "Approve?", asks: { key: "pr-1" } };
const STUCK = { status: "Stuck", asks: null, resume: { key: "build-1" }, answer: { key: "build-1" } };
/** Each row has what was sent as the views give it: the text by its key, or null for a resume. The last is how many subagents each working card has open, which is 0 for each where a row leaves it out. */
const COUNTS: [what: string, cards: object[], sent: Record<string, string | null>, furious: number, agitated: number, working: number, subagents?: number[]][] = [
  ["no card", [], {}, 0, 0, 0],
  ["cards that aren't working, of which one is stuck and one waits for approval,", ["Stuck", "No PR", "Approve?", "See PR", "On PR", "Finished"].map((status) => ({ status, asks: null })), {}, 1, 1, 0],
  ["each card that is working", [{ status: "Working", asks: null }, { status: "Stuck", asks: null }, { status: "Working", asks: null }], {}, 1, 0, 2],
  ["each stuck card, whether or not it can be resumed,", [STUCK, { status: "Stuck", asks: null, resume: null, answer: null }, ASKING], {}, 2, 1, 0],
  ["a card whose answer is on its way, as working", [ASKING, { status: "Asking", asks: { key: "plan-2" } }], { "plan-1": "yes" }, 0, 1, 1],
  ["a card whose approval is on its way, as working", [APPROVE, ASKING], { "pr-1": "yes" }, 0, 1, 1],
  ["a stuck card whose resume is on its way, as working", [STUCK, ASKING], { "build-1": null }, 0, 1, 1],
  ["a stuck card whose answer is on its way, as working", [STUCK, ASKING], { "build-1": "Sort by date" }, 0, 1, 1],
  ["the open subagents of the working cards alone, in the cards' order, with none for a card that has no number,", [
    { status: "Working", asks: null, subagents: 2 },
    { ...STUCK, subagents: 4 },
    { status: "Working", asks: null },
    { ...ASKING, subagents: 1 },
    { status: "Working", asks: null, subagents: 5 },
    { status: "On PR", asks: null, subagents: 3 },
    { status: "Working", asks: null, subagents: 0 },
  ], {}, 1, 1, 4, [2, 0, 5, 0]],
  ["the open subagents of a stuck card whose resume is on its way", [{ status: "Working", asks: null, subagents: 1 }, { ...STUCK, subagents: 3 }], { "build-1": null }, 0, 0, 2, [1, 3]],
];
for (const [what, cards, sent, furious, agitated, working, subagents = Array(working).fill(0)] of COUNTS) {
  test(`the pixel hive counts ${what} as ${furious} furious, ${agitated} agitated and ${working} working`, () => {
    assert.deepEqual(moodCounts(cards, sent), { furious, agitated, working, subagents });
    assert.equal(workingCount(cards, sent), working);
  });
}

test("each piece of the pixel hive has a GIF that is twice the size of its place and the edge round it, inside the picture, and so has the floor of the hive scene's strip", () => {
  assert.deepEqual(readdirSync(GIFS).sort(), [...Object.keys(PIECES), "strip"].map((name) => `${name}.gif`).sort());
  const strip = readFileSync(path.join(GIFS, "strip.gif"));
  assert.deepEqual([strip.toString("latin1", 0, 6), strip.readUInt16LE(6), strip.readUInt16LE(8)], ["GIF89a", 2 * (734 + 2), 2 * (136 + 2)]);
  assert.equal(framesOf("strip").length, 1, "it stands still");
  for (const [name, [left, top, width, height]] of Object.entries(PIECES) as [string, [number, number, number, number]][]) {
    const gif = readFileSync(path.join(GIFS, `${name}.gif`));
    assert.equal(gif.toString("latin1", 0, 6), "GIF89a");
    assert.deepEqual([gif.readUInt16LE(6), gif.readUInt16LE(8)], [2 * (width + 2), 2 * (height + 2)], name);
    assert.ok(left >= 0 && top >= 0 && left + width <= PICTURE.width && top + height <= PICTURE.height, name);
  }
});

test("bees.ts makes the GIFs of the bees and of the hive scene's floor that are in the repo, byte for byte", async () => {
  const copy = mkdtempSync(path.join(tmpdir(), "hive-bees-"));
  try {
    const mod = path.join(copy, "herdr/mods/hive");
    mkdirSync(mod, { recursive: true });
    cpSync(path.join(HERDR, "../package.json"), path.join(copy, "package.json")); // It says that the script is a module.
    cpSync(path.join(HERDR, "bees.ts"), path.join(copy, "herdr/bees.ts"));
    for (const name of ["bee-up.svg", "bee-flat.svg", "hive-art.js", "combs.js", "answers.js"]) cpSync(path.join(HERDR, "mods/hive", name), path.join(mod, name));
    await promisify(execFile)(process.execPath, [path.join(copy, "herdr/bees.ts")]);
    const small = BEES.flatMap((bee) => [1, 2, 3].map((count) => `${bee}-with-${count}`));
    assert.deepEqual(readdirSync(path.join(mod, "pixel")).sort(), [...BEES, ...small, ...AGITATED, ...FURIOUS, "strip"].map((name) => `${name}.gif`).sort());
    const made = ["bee-beat.gif", ...readdirSync(path.join(mod, "pixel")).map((name) => `pixel/${name}`)];
    for (const name of made) assert.ok(readFileSync(path.join(mod, name)).equals(readFileSync(path.join(HERDR, "mods/hive", name))), `${name} is as in the repo`);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
});

/**
 * The `length` pixels that GIF's `data` packs, each as its index in the colours, with codes of `bits` + 1 bits at first.
 *
 * A code after the first few stands for the run of the code before its own and the one pixel after that. Those are side by
 * side in the pixels, so where the run starts and how long it is are all that is kept of it.
 */
function unpack(data: Buffer, bits: number, length: number): Uint8Array {
  const clear = 1 << bits;
  const pixels = new Uint8Array(length);
  const [starts, lengths] = [new Int32Array(4096), new Int32Array(4096)];
  let [held, count, size, next, done, last] = [0, 0, bits + 1, clear + 2, 0, 0]; // `last` is how long the run before is, or 0 after a clear.
  for (const byte of data) {
    held |= byte << count;
    count += 8;
    while (count >= size) {
      const code = held & ((1 << size) - 1);
      held >>= size;
      count -= size;
      if (code === clear + 1) {
        assert.equal(done, length, "it has every pixel");
        return pixels;
      }
      if (code === clear) {
        [size, next, last] = [bits + 1, clear + 2, 0];
        continue;
      }
      if (last > 0 && next < 4096) {
        starts[next] = done - last;
        lengths[next++] = last + 1;
      }
      if (next === 1 << size && size < 12) size++;
      assert.ok(code < next, "the code is known");
      last = code < clear ? 1 : lengths[code]!;
      if (code < clear) pixels[done] = code;
      else for (let i = 0, from = starts[code]!; i < last; i++) pixels[done + i] = pixels[from + i]!; // One by one, since a run can go on into itself.
      done += last;
    }
  }
  throw new Error("the pixels have no end");
}

/** The pixels of each frame of a GIF of the pixel hive. */
function framesOf(name: string): Uint8Array[] {
  const gif = readFileSync(path.join(GIFS, `${name}.gif`));
  const length = gif.readUInt16LE(6) * gif.readUInt16LE(8);
  const frames: Uint8Array[] = [];
  let at = 13 + 3 * (2 << (gif[10]! & 7)); // After the colours.
  const blocks = () => {
    const parts: Buffer[] = [];
    for (; gif[at] !== 0; at += gif[at]! + 1) parts.push(gif.subarray(at + 1, at + 1 + gif[at]!));
    at++;
    return Buffer.concat(parts);
  };
  while (gif[at] !== 0x3b) {
    if (gif[at] === 0x21) {
      at += 2;
      blocks();
    } else {
      assert.equal(gif[at], 0x2c, `a frame at byte ${at} of ${name}`);
      const bits = gif[at + 10]!;
      at += 11;
      frames.push(unpack(blocks(), bits, length));
    }
  }
  return frames;
}

test("the loop of each place has a length that no other has, so that no two bees fly in step, and that the beat of the wings fits in", () => {
  const lengths = BEES.map((bee) => framesOf(bee).length);
  assert.deepEqual(lengths, [120, 100, 140, 112, 128, 96, 136, 108, 124, 104, 132, 116, 144, 92, 148, 88]);
  assert.equal(new Set(lengths).size, lengths.length);
  assert.ok(lengths.every((length) => length % 4 === 0));
});

for (const bee of BEES) {
  test(`each small bee behind ${bee} is one whole bee more, which beats its wings and covers no other`, () => {
    let before = framesOf(bee);
    for (const count of [1, 2, 3]) {
      const name = `${bee}-with-${count}`;
      const frames = framesOf(name);
      assert.equal(frames.length, before.length, `the frames of ${name}`);
      frames.forEach((pixels, i) => {
        const fewer = before[i]!;
        assert.equal(pixels.length, fewer.length);
        let [added, changed] = [0, 0];
        for (let at = 0; at < pixels.length; at++) {
          if (pixels[at] === fewer[at]) continue;
          if (fewer[at] === 0) added++;
          else changed++;
        }
        assert.equal(changed, 0, `frame ${i} of ${name} has the bees of the one before as they are there`);
        // The small bee has 22 pixels of the picture with its wings flat and 21 with them raised, and each is 4 of the GIF.
        assert.equal(added, i % 2 === 0 ? 88 : 84, `what frame ${i} of ${name} adds`);
      });
      before = frames;
    }
  });
}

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
