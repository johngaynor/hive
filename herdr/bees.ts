// Makes the bees that fly around the pixel hive, in herdr/mods/hive/pixel/. There
// are 16 places for them, with one GIF for each place and mood: bee-1.gif to
// bee-16.gif for a card that is working, agitated-1.gif to agitated-16.gif for one
// that asks you, and furious-1.gif to furious-16.gif for one that is stuck. Run it
// with `node herdr/bees.ts`. It takes no arguments and gives the same files each
// time.
//
// A working card's bee also has a small bee behind it for each subagent that the
// card has open, up to 3: bee-1-with-1.gif to bee-16-with-3.gif, where the first
// number is the place and the second how many small bees there are. They are the
// small bee that is behind the hive, and follow the card's bee along its loop.
//
// The first N places show N bees, so each has a loop of its own, with its own
// path, direction and length, and the bees don't move as one. An agitated bee
// wobbles a little on the loop of its place, and a furious one flies it in a
// zigzag. The art of the working bee is that of the old around.gif, which was
// drawn by hand: the sprites are below, in the same colours, and the other bees
// are made from them. Draw a bee by hand and its file replaces the one made here.
// Keep the names, and the size that PIECES in pieces.js gives its place.
//
// It makes bee-beat.gif in herdr/mods/hive/ too, the bee of a running test on the
// line beside the version, which beats its wings: bee-up.svg and then
// bee-flat.svg, beside it, for 220 ms each.
//
// And it makes strip.gif, a still picture of what never moves in the hive scene of
// hive-scene.js: the honeycomb floor and the cloud banks, whose shapes are in
// hive-art.js.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { LAYOUTS } from "./mods/hive/combs.js";
import { DARK, backgroundShapes } from "./mods/hive/hive-art.js";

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
/** The furious bee has reds too, and the agitated one a paler flush in their place. Each has a list of its own, since one more colour changes every byte of a GIF. */
const FURIOUS_COLORS = [...COLORS, "f0321e", "a81912"];
const AGITATED_COLORS = [...COLORS, "ff9484", "dc7262"];
const INDEX: Record<string, number> = { ".": 0, k: 1, Y: 2, b: 3, O: 4, D: 5, w: 6, s: 7, r: 8, R: 9 };

/** A bee as it faces left. */
interface Bee {
  /** What is above the body in each frame, in turn: the wings, flat and then raised, and any steam. Either 2 or 4 of them, so that they end where a loop does. */
  above: string[][];
  /** The same in every frame. */
  body: string[];
}

/** How a bee looks and flies. */
interface Mood {
  /** Its GIFs are this and the number of the place. */
  name: string;
  colors: string[];
  /** Which side of its loop it is on at `frame` of `frames`, from -1 to 1, where 0 is on the loop. It has to end where it began. */
  sway: (frame: number, frames: number) => number;
  /** The bee that is in front of the hive, which is big, and how far it swings to each side of its loop, in the pixels of the GIF. */
  near: Bee;
  nearSwing: number;
  /** The bee that is behind it, which is small. */
  far: Bee;
  farSwing: number;
}

const WORKING: Mood = {
  name: "bee",
  colors: COLORS,
  sway: () => 0,
  near: {
    above: [
      ["......swws.", "....wwwws.."],
      ["...ws.ws...", "...wwwws...", "....www...."],
    ],
    body: ["...kYYkYY..", ".bbkOOkOOO.", "bwbkOOkOOOk", ".bbkDDkDDD.", "...kDDkDD.."],
  },
  nearSwing: 0,
  far: {
    above: [["...ws..", "..wws.."], ["..wwws."]],
    body: [".YkYkY.", "bOkOkOk", ".DkDkD."],
  },
  farSwing: 0,
};

/** A little flushed, with a wobble about once a second. The near one has a brow low over its eye. The far one is too small for that. */
const AGITATED: Mood = {
  name: "agitated",
  colors: AGITATED_COLORS,
  sway: (frame, frames) => Math.sin((2 * Math.PI * Math.round(frames / 10) * frame) / frames),
  near: {
    above: WORKING.near.above,
    body: [".rrkYYkYY..", ".kkkOOkOOO.", "rwrkOOkOOOk", ".rRkDDkDDD.", "...kDDkDD.."],
  },
  nearSwing: 5,
  far: {
    above: WORKING.far.above,
    body: [".rkYkY.", "rrkOkOk", ".RkDkD."],
  },
  farSwing: 3,
};

/** Red in the face, with steam that rises from its head, and a zigzag from one side of its loop to the other. The near one has a brow that comes down to its eye. The far one is too small for that. */
const FURIOUS: Mood = {
  name: "furious",
  colors: FURIOUS_COLORS,
  sway: (frame) => [0, 1, 0, -1][frame % 4]!,
  near: {
    above: [
      ["......swws.", ".w..wwwws.."],
      ["ww.ws.ws...", "ww.wwwws...", "....www...."],
      [".ww........", "wwww.......", ".ww...swws.", "....wwwws.."],
      ["s.w........", ".s.........", "...ws.ws...", ".w.wwwws...", "....www...."],
    ],
    body: [".rkkYYkYY..", "rkrkOOkOOO.", "rwrkOOkOOOk", "rrRkDDkDDD.", ".RRkDDkDD.."],
  },
  nearSwing: 8,
  far: {
    above: [["...ws..", "w.wws.."], ["ww.....", "w.wwws."], ["ww.....", "ww.ws..", "..wws.."], ["s......", "..wwws."]],
    body: ["rrkYkY.", "rrkOkOk", "RrkDkD."],
  },
  farSwing: 4,
};

/** The path of a bee around the hive, on an ellipse, which it flies in front of the hive in its lower half and behind it in its upper. */
interface Loop {
  /** How many frames until it is where it began. A multiple of 4, so that its wings, its steam and its zigzag are too. */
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
  { frames: 124, start: 0.3, way: -1, across: 176, down: 102, tilt: 0.02, x: 214, y: 130, bob: 5, bobs: 6 },
  { frames: 104, start: 0.7, way: 1, across: 146, down: 78, tilt: -0.015, x: 218, y: 132, bob: 4, bobs: 5 },
  { frames: 132, start: 0.05, way: 1, across: 186, down: 98, tilt: 0.025, x: 216, y: 126, bob: 6, bobs: 3 },
  { frames: 116, start: 0.5, way: -1, across: 136, down: 92, tilt: -0.025, x: 214, y: 136, bob: 3, bobs: 7 },
  { frames: 144, start: 0.85, way: -1, across: 166, down: 112, tilt: 0.005, x: 220, y: 128, bob: 5, bobs: 4 },
  { frames: 92, start: 0.2, way: 1, across: 124, down: 64, tilt: -0.01, x: 216, y: 134, bob: 4, bobs: 6 },
  { frames: 148, start: 0.6, way: 1, across: 180, down: 82, tilt: 0.03, x: 212, y: 130, bob: 6, bobs: 5 },
  { frames: 88, start: 0.45, way: -1, across: 156, down: 106, tilt: -0.02, x: 218, y: 124, bob: 3, bobs: 4 },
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

/** The most small bees behind a working card's bee, which pieces.js has too. */
const MOST_SMALL = 3;
/** How far along the loop the first small bee is behind the card's bee, and each other one behind the one before it, in the pixels of the GIF. That is enough for none to cover another, whichever way they fly. */
const FIRST_GAP = 26;
const NEXT_GAP = 20;
/** The part of a frame that each step back along a loop takes, to measure how far it is. */
const STEP = 1 / 16;

/** When a bee was `distance` before where it is at `frame`, along its loop, as a frame that may have a part. A bee's speed changes along its loop, so this isn't the same number of frames everywhere. It may be before 0, which is a place on the loop too. */
function before(loop: Loop, frame: number, distance: number): number {
  let [at, left, from] = [frame, distance, where(loop, frame)];
  while (left > 0) {
    at -= STEP;
    const to = where(loop, at);
    left -= Math.hypot(to.x - from.x, to.y - from.y);
    from = to;
  }
  return at;
}

/** The pixels of one frame, with the bee of `mood` drawn in, and `small` small bees behind it. */
function draw(mood: Mood, loop: Loop, frame: number, small: number): Uint8Array {
  const pixels = new Uint8Array(WIDTH * HEIGHT);
  // The last in line first, and the card's own bee after them, so that it is on top.
  for (let i = small - 1; i >= 0; i--) {
    const at = before(loop, frame, FIRST_GAP + i * NEXT_GAP);
    const here = where(loop, at);
    paint(pixels, mood.far, frame, here.x, here.y, where(loop, at + 1).x > here.x);
  }
  const here = where(loop, frame);
  const next = where(loop, (frame + 1) % loop.frames);
  const [bee, swing] = here.near ? [mood.near, mood.nearSwing] : [mood.far, mood.farSwing];
  // A bee sways to one side of the loop and then the other, at a right angle to the way that it flies.
  const aside = (swing * mood.sway(frame, loop.frames)) / Math.hypot(next.x - here.x, next.y - here.y);
  // It faces left, so a bee that flies to the right is turned. That goes by the loop, or its sway would turn it back and forth.
  paint(pixels, bee, frame, here.x - (next.y - here.y) * aside, here.y + (next.x - here.x) * aside, next.x > here.x);
  return pixels;
}

/** Paints `bee` into `pixels` as it is at `frame`, with the middle of its body at `x` and `y`, turned to the right when `right`. */
function paint(pixels: Uint8Array, bee: Bee, frame: number, x: number, y: number, right: boolean): void {
  const over = bee.above[frame % bee.above.length]!;
  const rows = [...over, ...bee.body];
  const [width, height] = [rows[0]!.length * SCALE, rows.length * SCALE];
  // The body is what is kept still while the wings beat above it.
  const top = over.length * SCALE;
  const left = clamp(Math.round(x - width / 2), EDGE, WIDTH - EDGE - width);
  const above = clamp(Math.round(y - (height - top) / 2) - top, EDGE, HEIGHT - EDGE - height);
  rows.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) {
      const color = INDEX[row[right ? row.length - 1 - i : i]!]!;
      if (color === 0) continue;
      // The art is drawn at its own size, which is a whole pixel of the picture, so it is also at a multiple of it.
      const [x, y] = [left - (left % SCALE) + i * SCALE, above - (above % SCALE) + j * SCALE];
      for (let dy = 0; dy < SCALE; dy++) for (let dx = 0; dx < SCALE; dx++) pixels[(y + dy) * WIDTH + x + dx] = color;
    }
  });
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

/** A GIF of one frame of `shapes` on the dark, painted in their order, in a picture of `width` by `height`. As the other pictures, it is twice as big, with a clear pixel of its own on each side. What is outside it is left out. */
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

const { strip } = LAYOUTS;
const floor = still(backgroundShapes(strip), strip.width, strip.height);
writeFileSync(path.join(folder, "strip.gif"), floor);
console.log(`strip.gif: 1 frame, ${floor.length} bytes`);

for (const mood of [WORKING, AGITATED, FURIOUS]) {
  LOOPS.forEach((loop, i) => {
    for (let small = 0; small <= (mood === WORKING ? MOST_SMALL : 0); small++) {
      const name = `${mood.name}-${i + 1}${small > 0 ? `-with-${small}` : ""}.gif`;
      const frames = Array.from({ length: loop.frames }, (_, frame) => draw(mood, loop, frame, small));
      const file = gif(frames, mood.colors, WIDTH, HEIGHT, DELAY);
      writeFileSync(path.join(folder, name), file);
      console.log(`${name}: ${loop.frames} frames, ${file.length} bytes`);
    }
  });
}

/** The bees on the line beside the version: their folder, their size in pixels of their own, and their colours, after the clear one. */
const LINE_FOLDER = path.join(import.meta.dirname, "mods/hive");
const LINE_BEE = 16;
const LINE_COLORS = ["", "ffaf00", "875f00", "e9e4dc"];
/** The time that a running test's bee keeps its wings up, and then flat, in hundredths of a second. */
const BEAT = 22;

/**
 * One frame of the bee on the line, from its SVG, which is made of rectangles
 * in its own pixels. Like the pieces of the pixel hive, it is twice as big as it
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
