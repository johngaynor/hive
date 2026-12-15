// Makes the bees that fly around the pixel hive: one GIF for each, bee-1.gif to
// bee-8.gif, in herdr/mods/hive/pixel/. Run it with `node herdr/bees.ts`. It
// takes no arguments and gives the same files each time.
//
// The first N of them show N bees, so each has a loop of its own, with its own
// path, direction and length, and the bees don't move as one. The art is the
// bee of the old around.gif, which was drawn by hand: the sprites are below, in
// the same colours. Draw a bee by hand and its file replaces the one made here.
// Keep the names, and the size that PIECES in pieces.js gives its place.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/** The place of the bees in the picture, which is [85, 0, 214, 169] in PIECES. Each GIF is twice as big, with a clear pixel of the picture on each side. */
const WIDTH = 2 * (214 + 2);
const HEIGHT = 2 * (169 + 2);
/** Each pixel of the picture is this many of the GIF. */
const SCALE = 2;
/** The time of each frame, in hundredths of a second. */
const DELAY = 10;
/** How far from the edge a bee stays, which is out of the clear pixel on each side. */
const EDGE = 2 * SCALE;

/** Index 0 is clear. The others are the colours of the bee. */
const COLORS = ["", "2a1a06", "ffd75f", "6e450f", "ffaf00", "d78700", "f3eee4", "a9b4c4"];
const INDEX: Record<string, number> = { ".": 0, k: 1, Y: 2, b: 3, O: 4, D: 5, w: 6, s: 7 };

/** A bee as it faces left. The wings are above the body, which has the same rows in either beat of the wings. */
interface Bee {
  wings: [flat: string[], raised: string[]];
  body: string[];
}

/** The bee that is in front of the hive, which is big. */
const NEAR: Bee = {
  wings: [
    ["......swws.", "....wwwws.."],
    ["...ws.ws...", "...wwwws...", "....www...."],
  ],
  body: ["...kYYkYY..", ".bbkOOkOOO.", "bwbkOOkOOOk", ".bbkDDkDDD.", "...kDDkDD.."],
};

/** The bee that is behind it, which is small. */
const FAR: Bee = {
  wings: [["...ws..", "..wws.."], ["..wwws."]],
  body: [".YkYkY.", "bOkOkOk", ".DkDkD."],
};

/** The path of a bee around the hive, on an ellipse, which it flies in front of the hive in its lower half and behind it in its upper. */
interface Loop {
  /** How many frames until it is where it began. Even, so that its wings are too. */
  frames: number;
  /** Where on the ellipse it begins, as a part of a turn. */
  start: number;
  /** 1 for round the hive one way, -1 for the other. */
  way: 1 | -1;
  /** The radius to the sides and the radius up and down, and the tilt of the ellipse in turns. */
  across: number;
  down: number;
  tilt: number;
  /** The middle of the ellipse. */
  x: number;
  y: number;
  /** How far the bee drifts up and down as it flies, and how many times in a turn. */
  bob: number;
  bobs: number;
}

const LOOPS: Loop[] = [
  { frames: 120, start: 0.0, way: -1, across: 190, down: 108, tilt: 0.0, x: 216, y: 130, bob: 4, bobs: 5 },
  { frames: 100, start: 0.55, way: 1, across: 170, down: 96, tilt: 0.015, x: 218, y: 126, bob: 6, bobs: 4 },
  { frames: 140, start: 0.25, way: -1, across: 150, down: 84, tilt: -0.02, x: 212, y: 134, bob: 4, bobs: 7 },
  { frames: 112, start: 0.8, way: 1, across: 192, down: 114, tilt: -0.01, x: 216, y: 128, bob: 5, bobs: 3 },
  { frames: 128, start: 0.4, way: -1, across: 130, down: 70, tilt: 0.03, x: 220, y: 136, bob: 6, bobs: 6 },
  { frames: 96, start: 0.15, way: 1, across: 160, down: 100, tilt: 0.01, x: 212, y: 124, bob: 3, bobs: 5 },
  { frames: 136, start: 0.65, way: -1, across: 182, down: 90, tilt: -0.03, x: 216, y: 138, bob: 5, bobs: 4 },
  { frames: 108, start: 0.9, way: 1, across: 140, down: 110, tilt: 0.02, x: 218, y: 128, bob: 4, bobs: 8 },
];

/** Where a bee is at `frame`: the middle of its body, in the pixels of the GIF, and whether it is in front of the hive. */
function where(loop: Loop, frame: number) {
  const turn = loop.start + (loop.way * frame) / loop.frames;
  const angle = 2 * Math.PI * turn;
  const [along, up] = [loop.across * Math.cos(angle), loop.down * Math.sin(angle) + loop.bob * Math.sin(loop.bobs * angle)];
  const tilt = 2 * Math.PI * loop.tilt;
  return {
    x: loop.x + along * Math.cos(tilt) - up * Math.sin(tilt),
    y: loop.y + along * Math.sin(tilt) + up * Math.cos(tilt),
    near: Math.sin(angle) >= 0,
  };
}

/** The pixels of one frame, with the bee drawn in. */
function draw(loop: Loop, frame: number): Uint8Array {
  const here = where(loop, frame);
  const next = where(loop, (frame + 1) % loop.frames);
  const bee = here.near ? NEAR : FAR;
  const flat = frame % 2 === 0;
  const rows = [...bee.wings[flat ? 0 : 1], ...bee.body];
  const [width, height] = [rows[0]!.length * SCALE, rows.length * SCALE];
  // The body is what is kept still while the wings beat above it.
  const top = bee.wings[flat ? 0 : 1].length * SCALE;
  const left = clamp(Math.round(here.x - width / 2), EDGE, WIDTH - EDGE - width);
  const above = clamp(Math.round(here.y - (height - top) / 2) - top, EDGE, HEIGHT - EDGE - height);
  const right = next.x > here.x; // It faces left, so a bee that flies to the right is turned.
  const pixels = new Uint8Array(WIDTH * HEIGHT);
  rows.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) {
      const color = INDEX[row[right ? row.length - 1 - i : i]!]!;
      if (color === 0) continue;
      // The art is drawn at its own size, which is a whole pixel of the picture, so it is also at a multiple of it.
      const [x, y] = [left - (left % SCALE) + i * SCALE, above - (above % SCALE) + j * SCALE];
      for (let dy = 0; dy < SCALE; dy++) for (let dx = 0; dx < SCALE; dx++) pixels[(y + dy) * WIDTH + x + dx] = color;
    }
  });
  return pixels;
}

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

/** A GIF that goes round for ever, of frames the size of the picture, each cleared before the next. */
function gif(frames: Uint8Array[]): Buffer {
  const bits = 3; // For the 8 colours.
  const out: number[] = [...Buffer.from("GIF89a"), ...word(WIDTH), ...word(HEIGHT), 0b1_111_0_010, 0, 0];
  for (let i = 0; i < 1 << bits; i++) {
    const color = COLORS[i] ? parseInt(COLORS[i]!, 16) : 0;
    out.push(color >> 16, (color >> 8) & 255, color & 255);
  }
  out.push(0x21, 0xff, 11, ...Buffer.from("NETSCAPE2.0"), 3, 1, 0, 0, 0);
  for (const pixels of frames) {
    out.push(0x21, 0xf9, 4, (2 << 2) | 1, ...word(DELAY), 0, 0);
    out.push(0x2c, ...word(0), ...word(0), ...word(WIDTH), ...word(HEIGHT), 0, bits);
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

const folder = path.join(import.meta.dirname, "mods/hive/pixel");
mkdirSync(folder, { recursive: true });
LOOPS.forEach((loop, i) => {
  const frames = Array.from({ length: loop.frames }, (_, frame) => draw(loop, frame));
  const file = gif(frames);
  writeFileSync(path.join(folder, `bee-${i + 1}.gif`), file);
  console.log(`bee-${i + 1}.gif: ${loop.frames} frames, ${file.length} bytes`);
});
