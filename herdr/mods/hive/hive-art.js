// The shapes and colours of the hive scene, as its design draws them, in the design's
// own pixels. It imports nothing of Herdr's, so that the tests and herdr/bees.ts, which
// makes the still picture of the floor, can run it.
//
// The design fills each shape row by row, in whole pixels. So a shape here is its
// `color`, the row that it starts at, as `top`, and its `spans`, which are where each
// row from there starts and ends. Its outline, along the edges of those pixels, is a
// polygon that can be painted at any size and keeps the look of pixels.
//
// What moves is shapes of their own, placed anew each time: what blinks on a cell, the
// hive's door, the bubbles and the bees. A cell that rises or sinks is another shape at
// each height, in whole pixels, and a cloud another at each size and drift. moving.js
// says where each is, and how high.

/** The colours of a cell in each state: its top, the edge of that, and its walls. */
const STATES = {
  work: { top: "#ffab24", edge: "#ffd166", left: "#cd801d", right: "#955c15" },
  ask: { top: "#8fd0ff", edge: "#d3edff", left: "#4a86b5", right: "#2f5f86" },
  stuck: { top: "#d63b36", edge: "#ff8a7a", left: "#96241f", right: "#6b1714" },
  merge: { top: "#fff0b8", edge: "#ffffff", left: "#e0b04a", right: "#b0812a" },
  nopr: { top: "#4a3413", edge: "#ffd166", left: "#7a541c", right: "#553a12" },
  empty: { top: "#1d150c", edge: "#6d4c1c", left: "#4d3412", right: "#33220c" },
};
/** The bubble over a cell in each state that has one: its colour, the colour of its sign, and the sign. */
const BUBBLES = {
  ask: { color: "#8fd0ff", ink: "#17100a", sign: ["###", "..#", ".##", "...", ".#."] },
  stuck: { color: "#d63b36", ink: "#ffffff", sign: [".#.", ".#.", ".#.", "...", ".#."] },
  merge: { color: "#fff0b8", ink: "#17100a", sign: [".....", "....#", "#..#.", ".##..", "....."] },
  nopr: { color: "#ffd166", ink: "#17100a", sign: ["...", "###", "#.#", "###", "..."] },
};
/** Where the places of a comb are, in the widths and rows of its cells, from back to front. The one in the middle is its core. */
const AROUND = [[-0.5, -1], [0.5, -1], [-1, 0], [0, 0], [1, 0], [-0.5, 1], [0.5, 1]];
export const CORE = 3;
/** How far apart the cells of a comb and of the floor are, to the sides and from row to row. */
const ACROSS = 22;
const DOWN = 9.6;
/** A bee, a letter for each pixel, and the colour of each. It faces right. */
const BEE = ["..ww...", ".www...", "ykyky..", "kykykyd", ".kyky.."];
const BEE_COLORS = { w: "#f4efe2", y: "#ffb52e", k: "#1c1206", d: "#fff3d0" };
/** How high the core of a comb is once it is up, a cell with a card, and one with none, and those of one on a cloud, where a run of the tests is what a card is on the floor. */
export const HIGH = { core: 21, card: 18, empty: 6 };
export const CLOUD_HIGH = { core: 12, card: 11, empty: 5 };
/** How far over the top of its cell a bubble is. */
const OVER = 5;
/** The dark that the floor is on. */
export const DARK = "#0f0e0d";

/** The room that a cell, a comb on a cloud, the cloud, the hive and a bubble take round the point that they stand on or, for a bubble, point at. What blinks has it round the middle of its cell's top, and a bee, with the honey under it, round its own middle. */
export const CELL_BOX = { left: -11, top: -28, width: 22, height: 35 };
export const COMB_BOX = { left: -24, top: -25, width: 48, height: 37 };
export const CLOUD_BOX = { left: -40, top: -14, width: 80, height: 28 };
export const HIVE_BOX = { left: -60, top: -77, width: 108, height: 110 };
export const BUBBLE_BOX = { left: -5, top: -11, width: 11, height: 11 };
export const BLINK_BOX = { left: -5, top: -3, width: 10, height: 7 };
export const BEE_BOX = { left: -3, top: -2, width: 7, height: 7 };

/** `over`, of which `share` covers what is under it, on the colour `under`, as one colour. */
function mix(under, over, share) {
  const parts = (color) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
  const top = parts(over);
  return `#${parts(under).map((part, i) => Math.round(part + (top[i] - part) * share).toString(16).padStart(2, "0")).join("")}`;
}

/** The shape with these corners, filled as the design's `poly` does: each row whose middle is in it. */
function poly(corners, color) {
  const ys = corners.map(([, y]) => y);
  const last = Math.round(Math.max(...ys));
  const spans = [];
  let top = null;
  // Plain loops, since Herdr runs this far slower than node does, and stops a drawing after about 50 ms.
  for (let y = Math.round(Math.min(...ys)); y < last; y++) {
    const middle = y + 0.5;
    let from = Infinity;
    let to = -Infinity;
    for (let i = 0; i < corners.length; i++) {
      const a = corners[i];
      const b = corners[(i + 1) % corners.length];
      if (a[1] <= middle === b[1] <= middle) continue; // The edge doesn't cross the row.
      const cross = a[0] + ((middle - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
      if (cross < from) from = cross;
      if (cross > to) to = cross;
    }
    if (to <= from) continue;
    top ??= y;
    spans.push([Math.round(from), Math.max(Math.round(from) + 1, Math.round(to))]);
  }
  return { color, top: top ?? 0, spans };
}

function rect(x, y, width, height, color) {
  return { color, top: Math.round(y), spans: Array.from({ length: height }, () => [Math.round(x), Math.round(x) + width]) };
}

/** A flat ellipse with the radius `r`, as the design's `puff`. */
function puff(x, y, r, color) {
  const wide = new Map(); // How far each row goes to each side. Some rows are filled more than once.
  for (let j = -r; j <= r; j++) {
    const row = Math.round(j * 0.62);
    wide.set(row, Math.max(wide.get(row) ?? 0, Math.round(Math.sqrt(r * r - j * j) * 1.9)));
  }
  const rows = [...wide].filter(([, width]) => width > 0);
  return { color, top: y + rows[0][0], spans: rows.map(([, width]) => [x - width, x + width]) };
}

/** The top of a cell, `s` of its own size, around `x` and `y`. */
function hex(x, y, s, color) {
  return poly([[x, y - 6.5 * s], [x + 11 * s, y - 3.2 * s], [x + 11 * s, y + 3.2 * s], [x, y + 6.5 * s], [x - 11 * s, y + 3.2 * s], [x - 11 * s, y - 3.2 * s]], color);
}

/** The two walls that show of a cell that is `h` high, whose top is `s` of its own size, and that stands on `x` and `y`. */
function walls(x, y, h, left, right, s = 1) {
  const [wide, side, front] = [11 * s, 3.2 * s, 6.5 * s];
  return [
    poly([[x - wide, y + side - h], [x, y + front - h], [x, y + front], [x - wide, y + side]], left),
    poly([[x, y + front - h], [x + wide, y + side - h], [x + wide, y + side], [x, y + front]], right),
  ];
}

/** The lines across the walls of a cell that is `h` high, which are the design's see-through dark on the walls' own colours. */
function grooves(x, y, h, left, right) {
  const [onLeft, onRight] = [left, right].map((color) => mix(color, "#140c04", 0.35));
  const lines = [];
  for (let g = 4; g < h - 1; g += 5) {
    lines.push(poly([[x - 11, y + 3.2 - g], [x, y + 6.5 - g], [x, y + 7.5 - g], [x - 11, y + 4.2 - g]], onLeft));
    lines.push(poly([[x, y + 6.5 - g], [x + 11, y + 3.2 - g], [x + 11, y + 4.2 - g], [x, y + 7.5 - g]], onRight));
  }
  return lines;
}

/** What is on the top of a cell in each state that has something there, but its edge, its colour and what blinks. */
const MARKS = {
  merge: (x, y) => [rect(x - 4, y - 2, 4, 1, "#ffffff")],
  nopr: (x, y) => [hex(x, y, 0.45, "#1d150c")],
};

/** What blinks on the top of a cell: the middle of a working one, that of a stuck one, bright or dim, and the light of a core, on or off, also that of a small one on a cloud. */
const BLINKS = {
  pulse: () => hex(0, 0.5, 0.42, "#ffd166"),
  bright: () => hex(0, 0.5, 0.42, "#ff8a7a"),
  dim: () => hex(0, 0.5, 0.42, "#96241f"),
  on: () => rect(-5, 2.5, 2, 1, "#3ae02c"),
  off: () => rect(-5, 2.5, 2, 1, "#1c5a18"),
  "small on": () => rect(-2, 1.5, 1, 1, "#3ae02c"),
  "small off": () => rect(-2, 1.5, 1, 1, "#1c5a18"),
};
/** What blinks, by its name, on a cell whose top has its middle on the pixel 0, 0. */
export const blinkShapes = (name) => [BLINKS[name]()];

/** Where the cell of the floor in the column `q` and the row `r` is in the picture of `layout`. */
export function floorAt({ width, cy }, [q, r]) {
  return [Math.round(width / 2) + ACROSS * q + (r & 1 ? ACROSS / 2 : 0), cy + DOWN * r];
}

/** Where the hive stands in the picture, and the depth that it counts as beside the combs, which are at their own `y`. */
export function hiveAt({ width, cy }) {
  return { x: Math.round(width / 2), y: cy + 2, depth: cy + 4 };
}

/** Where the clouds of the rented machines are in the picture of `layout`, in the order that they fill: the outer column first, in each the rows in the middle first, and the left before the right. */
export function slotsOf({ width, cols, rows, y, dy, stag }) {
  const cx = Math.round(width / 2);
  const middle = (rows - 1) / 2;
  const order = Array.from({ length: rows }, (_, row) => row).sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle));
  return cols.flatMap((col, i) => order.flatMap((row) => [-1, 1].map((side) => [cx + side * col, y + row * dy + (i % 2 ? stag : 0)])));
}

/** What a comb that stands on `x` and `y`, `s` of its own size, is made of, from back to front: for each place of AROUND, the cell there, by its state in `cells`, `empty` or `core`, and the pixel that it stands on. The design has cells between two pixels too. Here each is on a whole one, so that all cells in one state are the same shapes. */
export function cellsOf(cells, x, y, s = 1) {
  return AROUND.map(([across, down], i) => ({ kind: i === CORE ? "core" : cells[i] ?? "empty", x: Math.round(x + across * ACROSS * s), y: Math.floor(y + down * DOWN * s) }));
}

/** Where the bubble over a cell that is `h` high, and stands on `x` and `y`, points at. */
export function bubbleAt(x, y, h) {
  return [x, y - h - OVER];
}

/** A cell of this kind, as cellsOf has it, which is `h` high, in whole pixels, and stands on the pixel 0, 0. It is in the middle of that pixel's row, where its corners are the sharpest. One on a cloud is `s` of its own size, and plainer. */
export function cellShapes(kind, h, s = 1) {
  const y = 0.5;
  const top = y - h;
  if (kind === "core") return [...walls(0, y, h, "#5c5b60", "#3b3a3f", s), hex(0, top, s, "#b5b4b9"), hex(0, top, 0.8 * s, "#828185"), ...(s === 1 ? [hex(0, top, 0.3, "#66656a")] : [])];
  const { top: color, edge, left, right } = STATES[kind];
  if (s !== 1) return [...walls(0, y, h, left, right, s), hex(0, top, s, edge), hex(0, top, 0.78 * s, color)];
  return [
    ...walls(0, y, h, left, right), ...grooves(0, y, h, left, right),
    hex(0, top, 1, edge), hex(0, top, kind === "empty" ? 0.78 : 0.8, color), ...(MARKS[kind]?.(0, top) ?? []),
  ];
}

/** These shapes, `x` to the right and `y` down from where they are. */
const shifted = (shapes, x, y) => shapes.map(({ color, top, spans }) => ({ color, top: top + y, spans: spans.map(([from, to]) => [from + x, to + x]) }));

/** A whole comb that stands on 0, 0, `s` of its own size: its `cells`, as cellsOf gives them for there, each with how `high` it is. */
export const combShapes = (cells, s) => cells.flatMap(({ kind, x, y, high }) => shifted(cellShapes(kind, high, s), x, y));

/** The puffs of a cloud, behind its comb and in front of it, from back to front: how far each is across and down from where the comb stands, its radius, its colour, and which way it drifts. */
const PUFFS = {
  behind: [[-33, -6, 9, "#4b5061", 1], [34, -7, 10, "#4b5061", -1], [-34, -8, 6, "#8a92a8", 1], [34, -10, 7, "#8a92a8", -1], [0, 2, 18, "#4b5061", 0]],
  before: [
    [-16, 9, 8, "#2c2f3a", 0], [16, 9, 8, "#2c2f3a", 0], [0, 11, 8, "#2c2f3a", 0],
    [-24, 5, 8, "#5b6174", 1], [-5, 8, 7, "#5b6174", 0], [13, 7, 8, "#5b6174", 0], [30, 4, 7, "#5b6174", -1],
    [-25, 3, 5, "#a3abc0", 1], [-5, 6, 4, "#8a92a8", 0], [13, 5, 5, "#a3abc0", 0], [31, 2, 4, "#8a92a8", -1],
  ],
};

/** How much of the size in PUFFS a cloud is drawn at in a layout with the scale `s`, when it is up to the share `size` of its full size. */
export const cloudScale = (size, s) => s * (0.55 + 0.45 * size);

/** The half of a cloud `behind` its comb or `before` it, which stands on 0, 0, is drawn at `scale`, and whose outer puffs are `drift` pixels from their places. */
export function cloudShapes(half, scale, drift) {
  return PUFFS[half].map(([x, y, r, color, way]) => puff(Math.round(x * scale) + way * drift, Math.round(y * scale), Math.max(2, Math.round(r * scale)), color));
}

/** A bee with its middle on 0, 0, which faces left with `flip`, and has a drop of honey under it with `honey`. */
export function beeShapes(flip, honey) {
  const pixels = BEE.flatMap((row, y) => [...row].flatMap((letter, i) => (letter === "." ? [] : [rect((flip ? 6 - i : i) - 3, y - 2, 1, 1, BEE_COLORS[letter])])));
  return honey ? [...pixels, rect(-1, 3, 2, 2, "#ffd166")] : pixels;
}

/** Whether a cell in this state has a bubble. */
export const hasBubble = (state) => state in BUBBLES;

/** The bubble of a cell in this state, which points at 0, 0. */
export function bubbleShapes(state) {
  const { color, ink, sign } = BUBBLES[state];
  const spans = [[-4, 5], ...Array(7).fill([-5, 6]), [-4, 5], [-1, 2], [0, 1]];
  const half = sign[0].length >> 1;
  return [
    { color, top: -11, spans },
    ...sign.flatMap((row, j) => [...row.matchAll(/#+/g)].map(({ 0: run, index }) => rect(index - half, j - 9, run.length, 1, ink))),
  ];
}

/** How far each side of the hive goes across, and down. */
const SIDE = { across: 42, down: 21 };
/** A point on the left side of the hive, and one on its right, `u` along and `v` up. */
const L = (u, v) => [-SIDE.across + SIDE.across * u, SIDE.down * u - v];
const R = (u, v) => [SIDE.across * u, SIDE.down - SIDE.down * u - v];

/** The hive's door, whose corner is `up` higher than usual. The hive stands on 0, 0. */
export const doorShapes = (up) => [poly([L(0.38, 1), L(0.68, 1), L(0.68, 6 + up), L(0.38, 9)], "#7a4210")];

/** The hive but for its door, which stands on 0, 0. */
export function hiveShapes() {
  const on = (side, u0, u1, v0, v1, color) => poly([side(u0, v0), side(u1, v0), side(u1, v1), side(u0, v1)], color);
  const dot = ([x, y], up, color) => rect(x, y - up, 2, 4, color);
  const line = ([u0, u1, v, left, right]) => [on(L, u0, u1, v, v + 1, mix(left, "#5a3208", 0.35)), on(R, u0, u1, v, v + 1, mix(right, "#321c04", 0.4))];
  const [lid, wide, deep] = [-53, 47, 23.5];
  return [
    poly([[-60, 9], [-42, 0], [1, 21], [-17, 30]], "#b4933a"),
    poly([[-51, 13.5], [-42, 18], [-24, 9], [-33, 4.5]], "#a08230"),
    poly([[-60, 9], [-17, 30], [-17, 32], [-60, 11]], "#6d5618"),
    on(L, 0, 1, 0, 46, "#cd801d"), on(R, 0, 1, 0, 46, "#955c15"),
    on(L, 0, 1, 27, 46, "#fbab26"), on(R, 0, 1, 27, 46, "#c07d1d"),
    on(L, 0, 1, 26, 27, "#8a5312"), on(R, 0, 1, 26, 27, "#6b410e"),
    ...[[0.45, 0.95, 20, "#cd801d", "#955c15"], [0.05, 0.3, 14, "#cd801d", "#955c15"], [0.7, 0.95, 9, "#cd801d", "#955c15"], [0.4, 0.9, 32, "#fbab26", "#c07d1d"]].flatMap(line),
    on(L, 0.32, 0.68, 1, 20, "#1c1206"),
    on(R, 0.35, 0.7, 15, 17, "#2b1907"),
    dot(L(0.12, 38), 1, "#1c1206"), dot(L(0.24, 38), 1, "#1c1206"),
    on(L, 0.36, 0.56, 34, 36, "#1c1206"),
    dot(L(0.84, 32), 0, "#3ae02c"),
    poly([[-wide, lid], [0, lid + deep], [0, lid + deep + 8], [-wide, lid + 8]], "#fcc94e"),
    poly([[0, lid + deep], [wide, lid], [wide, lid + 8], [0, lid + deep + 8]], "#d99c3a"),
    poly([[-wide, lid], [0, lid - deep], [wide, lid], [0, lid + deep]], "#ffe7ae"),
    poly([[-wide + 3, lid], [0, lid - deep + 1.5], [wide - 3, lid], [0, lid + deep - 1.5]], "#fcd281"),
    ...[[0, 0], [-12, 0], [12, 0], [-6, -5.4], [6, -5.4], [-6, 5.4], [6, 5.4]].map(([x, y], i) => hex(x, lid + y, 0.5, i ? "#fbbd59" : "#fcd05a")),
  ];
}

/** A number from 0 to 1 that is always the same for `a` and `b`. */
export function hash(a, b) {
  const n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

/** What never moves in the picture of `layout`: the cloud banks behind the places of the rented machines, and the floor, brighter round the hive. Some of it is outside the picture. */
export function backgroundShapes(layout) {
  const { width, height, cy, rx, ry, s } = layout;
  const cx = Math.round(width / 2);
  const banks = slotsOf(layout);
  const floor = [];
  for (let r = -18; r <= 18; r++) for (let q = -11; q <= 11; q++) {
    const [x, y] = floorAt(layout, [q, r]);
    const z = hash(r, q);
    if (Math.abs((x - cx) / rx) ** 2.6 + Math.abs((y - cy) / ry) ** 2.6 > 0.8 + z * 0.22 || y > height - 14) continue;
    const far = Math.hypot(x - cx, (y - cy - 5) * 2);
    const [edge, top] = far < 58 ? ["#e5bb62", z > 0.5 ? "#ffab24" : "#ffbd3a"] : far < 72 + z * 8 ? ["#a07a34", "#8f5a16"] : far < 88 + z * 6 ? ["#5f4413", "#4f3210"] : ["#30261a", z > 0.6 ? "#211915" : "#1a150e"];
    floor.push(...walls(x, y + 8, 8, "#2a2013", "#1c150c"), hex(x, y, 1, edge), hex(x, y, 0.84, top));
  }
  return [
    ...banks.map(([x, y]) => puff(x, y + 5, Math.round(23 * s), "#15161c")),
    ...banks.flatMap(([x, y]) => [puff(x - 8, y + 1, Math.round(13 * s), "#1b1d25"), puff(x + 11, y + 3, Math.round(10 * s), "#1b1d25")]),
    ...floor,
  ];
}

/** Whether two shapes have a pixel in common. */
function overlap(a, b) {
  const last = Math.min(a.top + a.spans.length, b.top + b.spans.length);
  for (let y = Math.max(a.top, b.top); y < last; y++) {
    const one = a.spans[y - a.top];
    const other = b.spans[y - b.top];
    if (one[0] < other[1] && other[0] < one[1]) return true;
  }
  return false;
}

/**
 * `shapes`, which are painted in their order, as fewer layers that look the same, each
 * the `shapes` of one `color` for one path. A shape goes into an earlier layer of its
 * colour when nothing that it overlaps is painted from there on. That holds for the
 * layer's own shapes too, since a path has a hole where two of its shapes overlap.
 */
export function layersOf(shapes) {
  const layers = [];
  for (const shape of shapes) {
    let into = null;
    for (let i = layers.length - 1; i >= 0; i--) {
      if (layers[i].shapes.some((other) => overlap(other, shape))) break;
      if (layers[i].color === shape.color) into = layers[i];
    }
    if (into === null) layers.push({ color: shape.color, shapes: [shape] });
    else into.shapes.push(shape);
  }
  return layers;
}

/** The corners of a shape, along the edges of its pixels: down its right side and up its left. */
export function outlineOf({ top, spans }) {
  const side = (which) => spans.flatMap((span, i) => {
    const x = span[which];
    return [...(spans[i - 1]?.[which] === x ? [] : [[x, top + i]]), ...(spans[i + 1]?.[which] === x ? [] : [[x, top + i + 1]])];
  });
  return [...side(1), ...side(0).reverse()];
}
