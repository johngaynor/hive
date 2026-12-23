// Makes the pictures of the hive's mod that are drawn by a script. Run it with
// `node herdr/bees.ts`. It takes no arguments and gives the same files each time.
//
// In herdr/mods/hive/pixel/ it makes panel.gif, strip.gif and square.gif, one for each
// layout of the hive scene of hive-scene.js: a still picture of what never moves there,
// the honeycomb floor and the cloud banks, whose shapes are in hive-art.js.
//
// It makes bee-beat.gif in herdr/mods/hive/ too, the bee of a running test on the
// line beside the version, which beats its wings: bee-up.svg and then
// bee-flat.svg, beside it, for 220 ms each.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { LAYOUTS } from "./mods/hive/combs.js";
import { DARK, backgroundShapes } from "./mods/hive/hive-art.js";

/** Each pixel of a picture is this many of the GIF. */
const SCALE = 2;
/** The time of the one frame of a still picture, in hundredths of a second. */
const DELAY = 10;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** The pixels as GIF packs them, with codes of `bits` + 1 bits at first. */
function pack(pixels: Uint8Array, bits: number): number[] {
  const clear = 1 << bits;
  const bytes: number[] = [];
  let [held, count, size, next] = [0, 0, bits + 1, clear + 2];
  const table = new Map<number, number>();
  const put = (code: number) => {
    held |= code << count;
    count += size;
    for (; count >= 8; count -= 8, held >>= 8) bytes.push(held & 255);
  };
  put(clear);
  let prefix = pixels[0]!;
  for (let i = 1; i < pixels.length; i++) {
    const key = (prefix << 8) | pixels[i]!;
    const known = table.get(key);
    if (known !== undefined) {
      prefix = known;
      continue;
    }
    put(prefix);
    if (next < 4096) {
      table.set(key, next);
      if (next === 1 << size && size < 12) size++;
      next++;
    } else {
      put(clear);
      table.clear();
      [size, next] = [bits + 1, clear + 2];
    }
    prefix = pixels[i]!;
  }
  put(prefix);
  put(clear + 1);
  if (count > 0) bytes.push(held & 255);
  return bytes;
}

const word = (value: number) => [value & 255, value >> 8];

/** A GIF that goes round for ever, of frames of `width` by `height`, each shown for `delay` hundredths of a second and cleared before the next. */
function gif(frames: Uint8Array[], colors: string[], width: number, height: number, delay: number): Buffer {
  const bits = Math.ceil(Math.log2(colors.length)); // 2 for 4 colours, 3 for 8, and 4 for up to 16.
  const out: number[] = [...Buffer.from("GIF89a"), ...word(width), ...word(height), 0b1_111_0_000 | (bits - 1), 0, 0];
  for (let i = 0; i < 1 << bits; i++) {
    const color = colors[i] ? parseInt(colors[i]!, 16) : 0;
    out.push(color >> 16, (color >> 8) & 255, color & 255);
  }
  out.push(0x21, 0xff, 11, ...Buffer.from("NETSCAPE2.0"), 3, 1, 0, 0, 0);
  for (const pixels of frames) {
    out.push(0x21, 0xf9, 4, (2 << 2) | 1, ...word(delay), 0, 0);
    out.push(0x2c, ...word(0), ...word(0), ...word(width), ...word(height), 0, bits);
    const data = pack(pixels, bits);
    for (let at = 0; at < data.length; at += 255) {
      const block = data.slice(at, at + 255);
      out.push(block.length, ...block);
    }
    out.push(0);
  }
  out.push(0x3b);
  return Buffer.from(out);
}

/** A shape of hive-art.js: its colour, the row that it starts at, and where each row from there starts and ends. */
interface Shape {
  color: string;
  top: number;
  spans: number[][];
}

/** A GIF of one frame of `shapes` on the dark, painted in their order, in a picture of `width` by `height`. It is twice as big, so that it stays sharp, with a clear pixel of its own on each side, which is cut off where it is drawn. What is outside it is left out. */
function still(shapes: Shape[], width: number, height: number): Buffer {
  const ground: Shape = { color: DARK, top: 0, spans: Array.from({ length: height }, () => [0, width]) };
  const all = [ground, ...shapes];
  const colors = ["", ...new Set(all.map(({ color }) => color.slice(1)))];
  const across = SCALE * (width + 2);
  const pixels = new Uint8Array(across * SCALE * (height + 2));
  for (const { color, top, spans } of all) {
    const index = colors.indexOf(color.slice(1));
    spans.forEach(([from, to], i) => {
      const y = top + i;
      if (y < 0 || y >= height) return;
      const [left, right] = [clamp(from!, 0, width), clamp(to!, 0, width)];
      for (let j = 0; j < SCALE; j++) {
        const row = (SCALE * (y + 1) + j) * across;
        pixels.fill(index, row + SCALE * (left + 1), row + SCALE * (right + 1));
      }
    });
  }
  return gif([pixels], colors, across, SCALE * (height + 2), DELAY);
}

const folder = path.join(import.meta.dirname, "mods/hive/pixel");
mkdirSync(folder, { recursive: true });

for (const [name, layout] of Object.entries(LAYOUTS)) {
  const floor = still(backgroundShapes(layout), layout.width, layout.height);
  writeFileSync(path.join(folder, `${name}.gif`), floor);
  console.log(`${name}.gif: 1 frame, ${floor.length} bytes`);
}

/** The bees on the line beside the version: their folder, their size in pixels of their own, and their colours, after the clear one. */
const LINE_FOLDER = path.join(import.meta.dirname, "mods/hive");
const LINE_BEE = 16;
const LINE_COLORS = ["", "ffaf00", "875f00", "e9e4dc"];
/** The time that a running test's bee keeps its wings up, and then flat, in hundredths of a second. */
const BEAT = 22;

/**
 * One frame of the bee on the line, from its SVG, which is made of rectangles
 * in its own pixels. Like the floors of the hive scene, it is twice as big as it
 * is drawn, with a clear pixel of its own on each side, which is cut off.
 */
function lineFrame(name: string): Uint8Array {
  const svg = readFileSync(path.join(LINE_FOLDER, name), "utf8");
  const size = SCALE * (LINE_BEE + 2);
  const pixels = new Uint8Array(size * size);
  for (const [, fill, d] of svg.matchAll(/<path[^>]*?fill="#([0-9a-f]{6})"[^>]*?d="([^"]+)"/g)) {
    const color = LINE_COLORS.indexOf(fill!);
    if (color < 1) throw new Error(`${name} has a colour that the GIF hasn't: #${fill}`);
    for (const [, x, y, w, h] of d!.matchAll(/M(\d+) (\d+)h(\d+)v(\d+)/g)) {
      for (let j = 0; j < SCALE * Number(h); j++) {
        const row = (SCALE * (Number(y) + 1) + j) * size;
        pixels.fill(color, row + SCALE * (Number(x) + 1), row + SCALE * (Number(x) + Number(w) + 1));
      }
    }
  }
  return pixels;
}

// A running test's bee beats its wings: up, as in bee-up.svg, then flat, as in bee-flat.svg, whose bodies are the same.
const beat = gif([lineFrame("bee-up.svg"), lineFrame("bee-flat.svg")], LINE_COLORS, SCALE * (LINE_BEE + 2), SCALE * (LINE_BEE + 2), BEAT);
writeFileSync(path.join(LINE_FOLDER, "bee-beat.gif"), beat);
console.log(`bee-beat.gif: 2 frames, ${beat.length} bytes`);
