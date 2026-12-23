import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { workingCount } from "../../herdr/mods/hive/pieces.js";

const HERDR = path.join(import.meta.dirname, "../../herdr");
const GIFS = path.join(HERDR, "mods/hive/pixel");

const ASKING = { status: "Asking", asks: { key: "plan-1" } };
const APPROVE = { status: "Approve?", asks: { key: "pr-1" } };
const STUCK = { status: "Stuck", asks: null, resume: { key: "build-1" }, answer: { key: "build-1" } };
/** Each row has what was sent as the views give it: the text by its key, or null for a resume. */
const COUNTS: [what: string, cards: object[], sent: Record<string, string | null>, working: number][] = [
  ["no card", [], {}, 0],
  ["cards that aren't working", ["Stuck", "No PR", "Approve?", "See PR", "On PR", "Finished"].map((status) => ({ status, asks: null })), {}, 0],
  ["each card that is working", [{ status: "Working", asks: null }, { status: "Stuck", asks: null }, { status: "Working", asks: null }], {}, 2],
  ["a stuck card, whether or not it can be resumed,", [STUCK, { status: "Stuck", asks: null, resume: null, answer: null }, ASKING], {}, 0],
  ["a card whose answer is on its way", [ASKING, { status: "Asking", asks: { key: "plan-2" } }], { "plan-1": "yes" }, 1],
  ["a card whose approval is on its way", [APPROVE, ASKING], { "pr-1": "yes" }, 1],
  ["a stuck card whose resume is on its way", [STUCK, ASKING], { "build-1": null }, 1],
  ["a stuck card whose answer is on its way", [STUCK, ASKING], { "build-1": "Sort by date" }, 1],
];
for (const [what, cards, sent, working] of COUNTS) {
  test(`with ${what}, ${working} count as working`, () => assert.equal(workingCount(cards, sent), working));
}

/** The still picture of each layout of the hive scene, by its name, and the layout's size. */
const FLOORS: [name: string, width: number, height: number][] = [["panel", 734, 210], ["square", 501, 460], ["strip", 734, 136]];
const FILES = FLOORS.map(([name]) => `${name}.gif`);

test("the only pictures of the hive scene are the floors of its three layouts, each twice the size of its layout and the edge round it, and still", () => {
  assert.deepEqual(readdirSync(GIFS).sort(), FILES);
  for (const [name, width, height] of FLOORS) {
    const gif = readFileSync(path.join(GIFS, `${name}.gif`));
    assert.deepEqual([gif.toString("latin1", 0, 6), gif.readUInt16LE(6), gif.readUInt16LE(8)], ["GIF89a", 2 * (width + 2), 2 * (height + 2)], name);
    assert.equal(framesOf(name).length, 1, `${name} stands still`);
  }
});

test("bees.ts makes the floors of the hive scene and the bee that beats its wings, byte for byte as in the repo, and nothing else", async () => {
  const copy = mkdtempSync(path.join(tmpdir(), "hive-bees-"));
  try {
    const mod = path.join(copy, "herdr/mods/hive");
    mkdirSync(mod, { recursive: true });
    cpSync(path.join(HERDR, "../package.json"), path.join(copy, "package.json")); // It says that the script is a module.
    cpSync(path.join(HERDR, "bees.ts"), path.join(copy, "herdr/bees.ts"));
    for (const name of ["bee-up.svg", "bee-flat.svg", "hive-art.js", "combs.js", "answers.js"]) cpSync(path.join(HERDR, "mods/hive", name), path.join(mod, name));
    const files = () => readdirSync(copy, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.relative(mod, path.join(entry.parentPath, entry.name)));
    const before = new Set(files());
    await promisify(execFile)(process.execPath, [path.join(copy, "herdr/bees.ts")]);
    const made = files().filter((name) => !before.has(name)).sort();
    assert.deepEqual(made, ["bee-beat.gif", ...FILES.map((name) => `pixel/${name}`)]);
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

/** The pixels of each frame of a picture of the hive scene. */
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
