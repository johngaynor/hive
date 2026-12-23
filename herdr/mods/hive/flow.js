// Where the Factories tab draws each part of a factory's flowchart: a box for
// each step, in a column by its longest distance from the start, the start and
// end marks, and each edge's path, arrowhead and the place of its words. It
// imports nothing of Herdr's, so that the tests can run it. factories.js draws.
//
// It is made from the factory's graph alone, as hive gives it, so it can't
// differ from what runs the cards. It also says which running cards are on
// which step, and the boxes get a row for them only when there are any.

const END = "end";
const START = "start";
/** Around the chart. */
const PAD = 20;
/** How wide and high the start and end marks are. */
const MARK = 20;
const BOX_W = 176;
const BOX_H = 92;
/** How much higher a box is for each chip on it. */
const CHIP_H = 20;
/** How much higher each box is for its row of cards, when the factory has any. */
export const CARD_H = 22;
/** Between the columns, where the words of straight edges go, and between the boxes of a column. */
const GAP = 200;
const ROW_GAP = 28;
/** How far apart the lanes over and under the boxes are. */
const LANE = 30;
/** How high the words over a line are. */
const WORDS = 14;
/** How round the corners of a curve are, and in how many short lines one is drawn. */
const BEND = 10;
const BEND_STEPS = 6;
/** How far from a box's middle an edge leaves it and one comes in, over and under it, so that the two don't lie on each other. */
const FAN = 14;
/** How long an arrowhead is. */
const HEAD = 7;
/** More lanes under the boxes than this, and the edges back are chips on their steps. */
const MOST_LANES = 3;

/**
 * @typedef {[number, number]} Point
 * @typedef {{ x: number, y: number, w: number, h: number }} Place
 * @typedef {{ name: string, column: number } & Place} Box
 * @typedef {{ from: string, to: string, when?: string, label?: string, kind: "straight" | "over" | "back", lane: number, points: Point[], head: Point[], labelAt: Place }} Edge
 * @typedef {{ to: string, label?: string, when?: string }} Chip
 */

/**
 * The flowchart of `graph`, as graphOf in src/factory/factory.ts gives it, where an
 * edge's `to` is "end" for the end. A back edge is one to a step already on the
 * path, found by a walk from the starts in their order, each step's edges in
 * theirs. When a step has one to itself, or the back edges would need more than
 * 3 lanes, they are `chips` on their steps, and not among `edges`. With
 * `cards`, each box has room for a row of cards, and all else is where it was.
 *
 * @param {{ steps: { name: string }[], starts: { step: string, label?: string }[], edges: { from: string, to: string, label?: string, when?: string }[] }} graph
 * @param {{ cards?: boolean }} [options]
 * @returns {{ boxes: Box[], start: { column: number } & Place, end: { column: number } & Place, edges: Edge[], chips: Record<string, Chip[]> | null, width: number, height: number }}
 */
export function layoutOf({ steps, starts, edges }, { cards = false } = {}) {
  const back = backEdges(steps, starts, edges);
  const forward = edges.filter((edge) => !back.has(edge));
  const columns = columnsOf(steps, forward);
  const endColumn = Math.max(0, ...steps.map(({ name }) => columns.get(name) ?? 1)) + 1;
  columns.set(END, endColumn);
  const column = (name) => (name === START ? 0 : columns.get(name) ?? 1);

  const backs = edges.filter((edge) => back.has(edge)); // In the factory's order, not the walk's.
  const backLanes = lanesOf(backs.map(({ from, to }) => [column(to), column(from)]));
  const fallsBack = backs.some(({ from, to }) => from === to) || backLanes.some((lane) => lane >= MOST_LANES);
  /** @type {Record<string, Chip[]> | null} */
  let chips = null;
  if (fallsBack) {
    chips = {};
    for (const { from, to, label, when } of backs) (chips[from] ??= []).push({ to, ...(label === undefined ? {} : { label }), ...(when === undefined ? {} : { when }) });
  }

  // Ways in, then each step's edges forwards, and what each is.
  const ins = starts.map(({ step, label }) => ({ from: START, to: step, ...(label === undefined ? {} : { label }) }));
  const ahead = [...ins, ...forward].map((edge) => ({ ...edge, kind: column(edge.to) === column(edge.from) + 1 ? "straight" : "over" }));
  const over = ahead.filter(({ kind }) => kind === "over");
  const overLanes = lanesOf(over.map(({ from, to }) => [column(from), column(to)]));
  const overCount = Math.max(0, ...overLanes.map((lane) => lane + 1));
  const underCount = fallsBack ? 0 : Math.max(0, ...backLanes.map((lane) => lane + 1));

  // The boxes, each column's in the factory's order.
  const most = chips === null ? 0 : Math.max(0, ...Object.values(chips).map((each) => each.length));
  const boxH = BOX_H + most * CHIP_H + (cards ? CARD_H : 0);
  const top = PAD + (overCount === 0 ? 0 : WORDS + overCount * LANE);
  const left = (c) => (c === 0 ? PAD : PAD + MARK + GAP + (c - 1) * (BOX_W + GAP));
  const rows = new Map();
  /** @type {Box[]} */
  const boxes = steps.map(({ name }) => {
    const c = column(name);
    const row = rows.get(c) ?? 0;
    rows.set(c, row + 1);
    return { name, column: c, x: left(c), y: top + row * (boxH + ROW_GAP), w: BOX_W, h: boxH };
  });
  const deepest = Math.max(1, ...rows.values());
  const bottom = top + deepest * boxH + (deepest - 1) * ROW_GAP;
  const middle = top + boxH / 2;
  const start = { column: 0, x: left(0), y: middle - MARK / 2, w: MARK, h: MARK };
  const end = { column: endColumn, x: left(endColumn), y: middle - MARK / 2, w: MARK, h: MARK };
  const places = new Map([[START, start], [END, end], ...boxes.map((box) => /** @type {[string, Place]} */ ([box.name, box]))]);
  const at = (name) => places.get(name) ?? start;
  const isMark = (name) => name === START || name === END;
  /** Where on the top or bottom of `name` an edge goes out of it or into it. */
  const across = (name, out) => {
    const { x, w } = at(name);
    return x + w / 2 + (isMark(name) ? 0 : out ? FAN : -FAN);
  };

  /** @type {Edge[]} */
  const drawn = ahead.map((edge) => {
    const from = at(edge.from);
    const to = at(edge.to);
    if (edge.kind === "straight") {
      /** @type {Point} */
      const a = [from.x + from.w, from.y + from.h / 2];
      /** @type {Point} */
      const b = [to.x, to.y + to.h / 2];
      const words = { x: a[0] + 8, y: (a[1] + b[1]) / 2 - 2 * WORDS - 4, w: b[0] - a[0] - 16, h: 2 * WORDS };
      return { ...edge, kind: "straight", lane: 0, points: [a, b], head: headOf(a, b), labelAt: words };
    }
    const lane = overLanes[over.indexOf(edge)] ?? 0;
    const y = top - (lane + 1) * LANE;
    const x1 = across(edge.from, true);
    const x2 = across(edge.to, false);
    /** @type {Point[]} */
    const corners = [[x1, from.y], [x1, y], [x2, y], [x2, to.y]];
    return { ...edge, kind: "over", lane, ...pathOf(corners), labelAt: wordsOn(x1, x2, y) };
  });
  if (!fallsBack) {
    backs.forEach((edge, i) => {
      const lane = backLanes[i] ?? 0;
      const y = bottom + (lane + 1) * LANE;
      const from = at(edge.from);
      const to = at(edge.to);
      const x1 = across(edge.from, false);
      const x2 = across(edge.to, true);
      /** @type {Point[]} */
      const corners = [[x1, from.y + from.h], [x1, y], [x2, y], [x2, to.y + to.h]];
      drawn.push({ ...edge, kind: "back", lane, ...pathOf(corners), labelAt: wordsOn(x1, x2, y) });
    });
  }
  return { boxes, start, end, edges: drawn, chips, width: end.x + end.w + PAD, height: bottom + underCount * LANE + PAD };
}

/**
 * The cards on each step of the factory whose folder is `folder`, by the
 * step's name, each step's in the order of `cards`. A card is on one only when
 * its run goes through that folder and the step it stands on is among `steps`,
 * so one with no run, of another folder, or past all its steps is on none. A
 * step with no card isn't there. The step is told by its name, since a card's
 * steps leave out those that only a label it doesn't have leads to.
 *
 * @template {{ factory: string | null, steps: string[], at: number }} C
 * @param {C[]} cards
 * @param {string} folder
 * @param {string[]} steps
 * @returns {Record<string, C[]>}
 */
export function cardsOnSteps(cards, folder, steps) {
  /** @type {Record<string, C[]>} */
  const on = {};
  for (const card of cards) {
    const step = card.steps[card.at];
    if (card.factory === folder && step !== undefined && steps.includes(step)) (on[step] ??= []).push(card);
  }
  return on;
}

/** The edges that go to a step on the path from the start, by a walk from each start in order, and each step's edges in theirs. Steps no start reaches are walked from after, in the factory's order. */
function backEdges(steps, starts, edges) {
  const back = new Set();
  const seen = new Set();
  const path = new Set();
  const walk = (name) => {
    if (name === END || seen.has(name)) return;
    seen.add(name);
    path.add(name);
    for (const edge of edges.filter(({ from }) => from === name)) {
      if (path.has(edge.to)) back.add(edge);
      else walk(edge.to);
    }
    path.delete(name);
  };
  for (const { step } of starts) walk(step);
  for (const { name } of steps) walk(name);
  return back;
}

/** Each step's longest distance from the start, along the ways in and the edges that aren't back. */
function columnsOf(steps, forward) {
  const columns = new Map(steps.map(({ name }) => [name, 1]));
  // With no edges back, the longest distances settle within as many rounds as there are steps.
  for (let round = 0; round <= steps.length; round++) {
    for (const { from, to } of forward) {
      if (to !== END && columns.has(from) && columns.has(to)) columns.set(to, Math.max(columns.get(to), columns.get(from) + 1));
    }
  }
  return columns;
}

/** A lane for each span of columns, the lowest that no span before it in that lane shares a column with. */
function lanesOf(spans) {
  /** @type {number[]} */
  const lanes = [];
  spans.forEach(([a, b], i) => {
    const [low, high] = a <= b ? [a, b] : [b, a];
    const taken = new Set(spans.slice(0, i).flatMap(([c, d], j) => (Math.min(c, d) <= high && low <= Math.max(c, d) ? [lanes[j]] : [])));
    let lane = 0;
    while (taken.has(lane)) lane++;
    lanes.push(lane);
  });
  return lanes;
}

/** Where the words of an edge go, over its line along a lane from `x1` to `x2` at `y`. */
function wordsOn(x1, x2, y) {
  const room = BEND + 4;
  return { x: Math.min(x1, x2) + room, y: y - WORDS - 2, w: Math.max(0, Math.abs(x2 - x1) - 2 * room), h: WORDS };
}

/**
 * The short lines through `corners`, with each corner rounded, and the arrowhead at the last.
 * @param {Point[]} corners
 * @returns {{ points: Point[], head: Point[] }}
 */
function pathOf(corners) {
  return { points: rounded(corners, BEND), head: headOf(corners[corners.length - 2], corners[corners.length - 1]) };
}

/**
 * The points of the short lines through `corners`, from the first to the last, with each one between them rounded by
 * `radius`, or by half of the shorter of the two runs that meet there when that is less. graph.js rounds its loops with
 * it too.
 * @param {Point[]} corners
 * @param {number} radius
 * @returns {Point[]}
 */
export function rounded(corners, radius) {
  /** @type {Point[]} */
  const points = [corners[0]];
  for (let i = 1; i < corners.length - 1; i++) {
    const [before, corner, after] = [corners[i - 1], corners[i], corners[i + 1]];
    const r = Math.min(radius, distance(before, corner) / 2, distance(corner, after) / 2);
    const a = toward(corner, before, r);
    const b = toward(corner, after, r);
    for (let s = 0; s <= BEND_STEPS; s++) {
      const u = s / BEND_STEPS;
      // A quadratic curve from a to b that the corner pulls on.
      points.push([(1 - u) ** 2 * a[0] + 2 * (1 - u) * u * corner[0] + u ** 2 * b[0], (1 - u) ** 2 * a[1] + 2 * (1 - u) * u * corner[1] + u ** 2 * b[1]]);
    }
  }
  points.push(corners[corners.length - 1]);
  return points;
}

/** An arrowhead at `tip`, pointing from `from`. */
function headOf(from, tip) {
  const length = distance(from, tip) || 1;
  const [dx, dy] = [(tip[0] - from[0]) / length, (tip[1] - from[1]) / length];
  const base = [tip[0] - dx * HEAD, tip[1] - dy * HEAD];
  /** @type {Point[]} */
  const head = [tip, [base[0] - (dy * HEAD) / 2, base[1] + (dx * HEAD) / 2], [base[0] + (dy * HEAD) / 2, base[1] - (dx * HEAD) / 2]];
  return head;
}

const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** The point `by` from `from` toward `to`. */
function toward(from, to, by) {
  const length = distance(from, to) || 1;
  return [from[0] + ((to[0] - from[0]) * by) / length, from[1] + ((to[1] - from[1]) * by) / length];
}
