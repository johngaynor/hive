import assert from "node:assert/strict";
import { test } from "node:test";
import { graphOf, subIssueCounts, subIssueKinds } from "../../herdr/mods/hive/graph.js";

const API = ["Space/api"];
const WEB = ["Space/web"];

/** An open issue of the space api, whose id is its identifier too, blocked by the issues `blockers`. */
function issue(id: string, ...blockers: string[]) {
  return { id, identifier: id, title: `Issue ${id}`, state: { name: "Todo", type: "unstarted", position: 1 }, parent: null, labels: API, blockers: blockers.map((each) => ({ id: each })) };
}
/** The same, of the space web. */
const web = (id: string, ...blockers: string[]) => ({ ...issue(id, ...blockers), labels: WEB });

type Card = { issue: { id: string }; space: string | null; column: number; row: number };
type Graph = { columns: { heading: string }[]; cards: Card[]; free: Card[] };

/** The graph as it shows: each column's heading and the ids of its cards from the top, one of another space with its space, and the No relations cards in their rows. */
function shown({ columns, cards, free }: Graph) {
  const name = ({ issue: { id }, space }: Card) => (space === null ? id : `${id} [${space}]`);
  const placed = columns.map(({ heading }, at) => [heading, cards.filter(({ column }) => column === at).sort((a, b) => a.row - b.row).map(name)]);
  const rows: string[][] = [];
  for (const card of free) (rows[card.row] ??= []).push(name(card));
  return { columns: placed, free: rows };
}

/** Width enough for three cards in a row of No relations. */
const WIDE = 600;

/** Each row is the team's whole list, of which the space api has its own, the ids of those that the search finds, or null for no search, the width it has, and what shows. */
const GRAPHS: [what: string, all: object[], finds: string[] | null, width: number, graph: ReturnType<typeof shown>][] = [
  ["a chain has a column for each step", [issue("3", "2"), issue("2", "1"), issue("1")], null, WIDE, { columns: [["Nothing blocks it", ["1"]], ["Waits for 1 step", ["2"]], ["Waits for 2 steps", ["3"]]], free: [] }],
  [
    "a diamond puts the issue past its deepest blocker",
    [issue("4", "3", "1"), issue("3", "2"), issue("2", "1"), issue("1")],
    null,
    WIDE,
    { columns: [["Nothing blocks it", ["1"]], ["Waits for 1 step", ["2"]], ["Waits for 2 steps", ["3"]], ["Waits for 3 steps", ["4"]]], free: [] },
  ],
  [
    "free-standing issues are under No relations, in the list's order, wrapping to the width",
    [issue("5"), issue("4", "3"), issue("3"), issue("2"), issue("1")],
    null,
    300,
    { columns: [["Nothing blocks it", ["3"]], ["Waits for 1 step", ["4"]]], free: [["5"], ["2"], ["1"]] },
  ],
  ["a row of No relations has as many cards as the width holds", [issue("5"), issue("4"), issue("3"), issue("2"), issue("1")], null, WIDE, { columns: [], free: [["5", "4", "3"], ["2", "1"]] }],
  ["a loop of two is all drawn, and the relation that closes it doesn't count", [issue("2", "1"), issue("1", "2")], null, WIDE, { columns: [["Nothing blocks it", ["1"]], ["Waits for 1 step", ["2"]]], free: [] }],
  [
    "a loop of three is all drawn, and the relation that closes it doesn't count",
    [issue("3", "2"), issue("2", "1"), issue("1", "3")],
    null,
    WIDE,
    { columns: [["Nothing blocks it", ["1"]], ["Waits for 1 step", ["2"]], ["Waits for 2 steps", ["3"]]], free: [] },
  ],
  [
    "another space's issue that blocks one of the space's own is a card, and one that doesn't isn't",
    [issue("3", "2"), web("2"), web("1")],
    null,
    WIDE,
    { columns: [["Nothing blocks it", ["2 [web]"]], ["Waits for 1 step", ["3"]]], free: [] },
  ],
  ["a blocker that is closed or of another team isn't in the list, and is left out", [issue("2", "closed"), issue("1", "other-team")], null, WIDE, { columns: [], free: [["2", "1"]] }],
  [
    "a parent with sub-issues is drawn as any other",
    [{ ...issue("3"), parent: { id: "1" } }, { ...issue("2", "1"), parent: { id: "1" } }, issue("1")],
    null,
    WIDE,
    { columns: [["Nothing blocks it", ["1"]], ["Waits for 1 step", ["2"]]], free: [["3"]] },
  ],
  [
    "a search that leaves out a blocker leaves its column out, and the blocked card keeps its own",
    [issue("4"), issue("3", "2"), issue("2", "1"), issue("1")],
    ["3", "4"],
    WIDE,
    { columns: [["Waits for 2 steps", ["3"]]], free: [["4"]] },
  ],
  [
    "a search keeps another space's blocker only when it finds an issue that it blocks",
    [issue("4", "2"), issue("3", "1"), web("2"), issue("1")],
    ["3"],
    WIDE,
    { columns: [["Waits for 1 step", ["3"]]], free: [] },
  ],
  [
    "a search that finds what another space's issue blocks keeps that one",
    [issue("4", "2"), issue("3", "1"), web("2"), issue("1")],
    ["4"],
    WIDE,
    { columns: [["Nothing blocks it", ["2 [web]"]], ["Waits for 1 step", ["4"]]], free: [] },
  ],
];
for (const [what, all, finds, width, graph] of GRAPHS) {
  test(`in the Dependencies tab, ${what}`, () => {
    const own = all.filter(({ labels }: any) => labels.includes("Space/api"));
    const found = finds === null ? own : own.filter(({ id }: any) => finds.includes(id));
    assert.deepEqual(shown(graphOf(found, all, "Space/api", width)), graph);
  });
}

test("in the Dependencies tab with no one space's label, as with ALL chosen, a blocker of one space and what it blocks in another are both cards with a line, and neither is another space's", () => {
  const all = [issue("2", "1"), web("1")];
  const graph = graphOf(all, all, null, WIDE);
  assert.deepEqual(shown(graph), { columns: [["Nothing blocks it", ["1"]], ["Waits for 1 step", ["2"]]], free: [] });
  assert.deepEqual(graph.links.map(({ from, to }: { from: string; to: string }) => [from, to]), [["1", "2"]]);
});

type Box = { left: number; top: number; width: number; height: number };
type Point = [x: number, y: number];
type Stretch = [a: Point, b: Point];
type Link = { from: string; to: string; points: Point[]; chevron: Point[] };

/** The straight stretches between the points of a line. */
const stretches = (points: Point[]): Stretch[] => points.slice(1).map((point, at) => [points[at]!, point]);
/** Whether the stretch has some of its length inside the box, more than on its edge, or is a point inside it. */
function inside([a, b]: Stretch, { left, top, width, height }: Box): boolean {
  let [enters, leaves] = [0, 1];
  for (const [from, to, low, high] of [[a[0], b[0], left, left + width], [a[1], b[1], top, top + height]] as const) {
    if (from === to) {
      if (from <= low || from >= high) return false;
      continue;
    }
    const [one, other] = [(low - from) / (to - from), (high - from) / (to - from)];
    enters = Math.max(enters, Math.min(one, other));
    leaves = Math.min(leaves, Math.max(one, other));
  }
  return leaves - enters > 1e-9;
}
/** Whether two stretches lie on each other for some length, both across or both up or down. */
const together = (one: Stretch, other: Stretch) => [0, 1].some((along) => {
  const level = 1 - along;
  const at = one[0][level];
  if ([one[1], ...other].some((point) => point[level] !== at)) return false;
  const [a, b] = [one, other].map((each) => each.map((point) => point[along]!).sort((x, y) => x - y));
  return Math.min(a![1]!, b![1]!) - Math.max(a![0]!, b![0]!) > 0;
});
/** The points of the curve from `a` that `b` and `c` pull on to `d`, in 12 equal steps. */
const cubic = (a: Point, b: Point, c: Point, d: Point) => Array.from({ length: 13 }, (_, step) => {
  const t = step / 12;
  return [0, 1].map((i) => (1 - t) ** 3 * a[i]! + 3 * (1 - t) ** 2 * t * b[i]! + 3 * (1 - t) * t ** 2 * c[i]! + t ** 3 * d[i]!) as Point;
});
/** The points of a corner's curve from `a` to `b`, which `corner` pulls on, in 6 equal steps. */
const bend = (a: Point, corner: Point, b: Point) => Array.from({ length: 7 }, (_, step) => {
  const t = step / 6;
  return [0, 1].map((i) => (1 - t) ** 2 * a[i]! + 2 * (1 - t) * t * corner[i]! + t ** 2 * b[i]!) as Point;
});
/** Fails unless the points are those expected, but for what rounding does to them. */
function near(points: Point[], expected: Point[], why: string) {
  assert.equal(points.length, expected.length, why);
  points.forEach(([x, y], at) => assert.ok(Math.hypot(x - expected[at]![0], y - expected[at]![1]) < 1e-6, `${why}: ${x},${y} is not ${expected[at]}`));
}

/** The design's sample issues, API-12 to API-23, in the order of its columns from the top, each with what blocks it. API-21, API-22 and API-23 have no relations. */
const DESIGN = [
  issue("13"), issue("12"), issue("14"),
  issue("19", "13"), issue("15", "12"), issue("16", "12", "14"),
  issue("17", "15", "16"), issue("18", "16"),
  issue("20", "17", "18"),
  issue("21"), issue("22"), issue("23"),
];

/**
 * Each row is the team's whole list, the ids of those that the search finds, or null for no search, how wide and high
 * the graph is, and the relations that have a connector, each as blocker>blocked and how many points its line has: 2 when
 * it is straight, 13 for a curve, 26 for two with a column between them, and 30 for a loop. The last is the ids of those
 * whose card of the repo has steps, when any does, so that they have bars.
 */
const LINKS: [what: string, all: object[], finds: string[] | null, size: [width: number, height: number], links: string[], steps?: string[]][] = [
  ["one that blocks three has a line to each", [issue("4", "1"), issue("3", "1"), issue("2", "1"), issue("1")], null, [304, 220], ["1>4 2", "1>3 13", "1>2 13"]],
  ["one that four block has a line from each, and grows to fit them", [issue("5", "4", "3", "2", "1"), issue("4"), issue("3"), issue("2"), issue("1")], null, [304, 284], ["4>5 2", "3>5 13", "2>5 13", "1>5 13"]],
  ["one that six block has a line from each, over a wider gap", [issue("7", "6", "5", "4", "3", "2", "1"), issue("6"), issue("5"), issue("4"), issue("3"), issue("2"), issue("1")], null, [312, 412], ["6>7 2", "5>7 2", "4>7 13", "3>7 13", "2>7 13", "1>7 13"]],
  ["a relation that skips a column crosses it under its cards", [issue("3", "2", "1"), issue("2", "1"), issue("1")], null, [464, 109], ["2>3 2", "1>3 26", "1>2 2"]],
  ["two relations that cross keep apart", [issue("D", "B"), issue("C", "A"), issue("A"), issue("B")], null, [304, 156], ["B>D 13", "A>C 13"]],
  ["a loop of two goes round below the cards", [issue("2", "1"), issue("1", "2")], null, [368, 109], ["1>2 2", "2>1 30"]],
  ["a loop of three goes round below the cards, back over two columns", [issue("3", "2"), issue("2", "1"), issue("1", "3")], null, [528, 109], ["2>3 2", "1>2 2", "3>1 30"]],
  ["another space's blocker has a line too", [issue("3", "2"), web("2")], null, [304, 92], ["2>3 2"]],
  ["the design's sample issues", DESIGN, null, [624, 328], ["13>19 2", "12>15 2", "12>16 13", "14>16 2", "15>17 13", "16>17 13", "16>18 13", "17>20 2", "18>20 13"]],
  ["a search that hides one end leaves that relation out", [issue("3", "2", "1"), issue("2", "1"), issue("1")], ["3", "2"], [304, 92], ["2>3 2"]],
  ["columns where only some cards have bars, one of them with a line straight into its third port", [issue("T", "W", "V"), issue("Y", "V"), issue("W"), issue("V")], null, [304, 172], ["W>T 2", "V>T 13", "V>Y 2"], ["W", "Y"]],
  ["a relation that skips a column crosses it under a card with bars", [issue("3", "2", "1"), issue("2", "1"), issue("1")], null, [464, 125], ["2>3 2", "1>3 26", "1>2 2"], ["2"]],
  ["a loop goes round below a card with bars", [issue("2", "1"), issue("1", "2")], null, [368, 125], ["1>2 2", "2>1 30"], ["1"]],
];
for (const [what, all, finds, size, expected, steps = []] of LINKS) {
  test(`in the Dependencies tab, ${what}, each line on its own, from the blocker's right edge into the blocked card's left`, () => {
    const own = all.filter(({ labels }: any) => labels.includes("Space/api"));
    const found = finds === null ? own : own.filter(({ id }: any) => finds.includes(id));
    const { columns, cards, free, links, width, height } = graphOf(found, all, "Space/api", WIDE, ({ id }: { id: string }) => steps.includes(id)) as unknown as { columns: Box[]; cards: (Box & Card)[]; free: (Box & Card)[]; links: Link[]; width: number; height: number };
    assert.deepEqual([width, height], size);
    columns.forEach((_, at) => {
      const column = cards.filter((one) => one.column === at).sort((a, b) => a.row - b.row);
      for (const [i, one] of column.slice(1).entries()) assert.equal(one.top - (column[i]!.top + column[i]!.height), 16, `${one.issue.id} is 16 under the card above it`);
    });
    assert.deepEqual(links.map(({ from, to, points }) => `${from}>${to} ${points?.length}`), expected);
    const boxes = [...cards, ...free];
    const right = (column: number) => columns[column]!.left + columns[column]!.width;
    /** How far down the lowest of the cards goes. */
    const bottom = (some: Box[]) => Math.max(...some.map((box) => box.top + box.height));
    const card = (id: string) => cards.find(({ issue }) => issue.id === id)!;
    const ports = new Map<string, number[]>();
    const port = (key: string, y: number) => ports.set(key, [...(ports.get(key) ?? []), y]);

    for (const { from, to, points, chevron } of links) {
      const [blocker, blocked] = [card(from), card(to)];
      const name = `${from}>${to}`;
      const [first, last] = [points[0]!, points.at(-1)!];
      const [edge, y] = [blocked.left, last[1]];
      assert.equal(first[0], blocker.left + blocker.width, `${name} leaves the blocker's right edge`);
      assert.equal(last[0], edge - 5, `${name} ends 5 before the blocked card's left edge`);
      assert.deepEqual(chevron, [[edge - 6, y - 4], [edge, y], [edge - 6, y + 4]], `${name} has a chevron whose tip is on the blocked card's edge, at the height of its line`);
      port(`${from} right`, first[1]);
      port(`${to} left`, y);
      for (const stretch of [...stretches(points), ...stretches(chevron)]) {
        assert.ok(boxes.every((one) => !inside(stretch, one)), `${name} goes through no card`);
      }

      if (blocker.column >= blocked.column) {
        const corners = [0, 1, 2, 3].map((at) => points.slice(1 + 7 * at, 8 + 7 * at));
        corners.forEach((corner, at) => {
          const [a, b] = [corner[0]!, corner[6]!];
          const turn: Point = at % 2 === 0 ? [b[0], a[1]] : [a[0], b[1]]; // From across to up or down, or the other way.
          assert.deepEqual([a, b].map((end) => Math.hypot(end[0] - turn[0], end[1] - turn[1])), [8, 8], `${name} turns with a radius of 8`);
          near(corner, bend(a, turn, b), `${name} is rounded at each corner`);
        });
        const [[, out], [down, below], [up], [, into]] = [corners[0]![0]!, corners[1]![0]!, corners[2]![6]!, corners[3]![6]!];
        assert.deepEqual([out, into], [first[1], y], `${name} goes straight out of its port and into the other`);
        assert.ok(down > right(blocker.column) && up < edge, `${name} goes down in the gap after its blocker and up in the one before the blocked card`);
        assert.equal(corners[0]![6]![0], down, `${name} goes straight down`);
        assert.equal(corners[2]![0]![1], corners[1]![6]![1], `${name} goes straight back`);
        assert.equal(corners[3]![0]![0], up, `${name} goes straight up`);
        assert.ok(corners[1]![6]![1] > bottom(cards) && below > first[1], `${name} goes back below all the cards`);
        continue;
      }
      let at = 0;
      for (let column = blocker.column + 1; column <= blocked.column; column++) {
        const [start, x2] = [points[at]!, columns[column]!.left];
        const end = column === blocked.column ? x2 - 5 : x2;
        assert.equal(start[0], right(column - 1), `${name} comes into the gap at its left`);
        if (points[at + 1]![0] === end) {
          assert.equal(points[at + 1]![1], start[1], `${name} is straight across the gap only at the same height`);
          at += 1;
        } else {
          const y2 = points[at + 12]![1];
          assert.notEqual(y2, start[1], `${name} is a curve across the gap only between two heights`);
          const middle = (start[0] + x2) / 2;
          near(points.slice(at, at + 13), cubic(start, [middle, start[1]], [middle, y2], [end, y2]), `${name} is a curve across the gap`);
          at += 12;
        }
        if (column === blocked.column) break;
        const track = points[at]![1];
        assert.deepEqual(points[at + 1], [right(column), track], `${name} is straight across the column that it skips`);
        assert.ok(track > bottom(cards.filter((one) => one.column === column)), `${name} is under the lowest card of the column that it skips`);
        at += 1;
      }
      assert.equal(at, points.length - 1, `${name} has no other points`);
    }
    for (const [edge, ys] of ports) {
      const { top, height } = card(edge.split(" ")[0]!);
      assert.equal(new Set(ys).size, ys.length, `the ports on ${edge} are each at a height of its own`);
      assert.ok(ys.every((y) => (y - top) % 16 === 0 && y >= top + 16 && y <= top + height - 16), `the ports on ${edge} are 16 apart, and the card is tall enough for them`);
    }
    links.forEach((one, at) => {
      for (const other of links.slice(at + 1)) {
        for (const a of stretches(one.points)) {
          for (const b of stretches(other.points)) assert.ok(!together(a, b), `${one.from}>${one.to} and ${other.from}>${other.to} share no stretch of line`);
        }
      }
    });
  });
}

/** An issue with six sub-issues of the status type `type`, which are bars on its card unless they don't count. */
const parent = (one: object, type: string) => ({ ...one, subIssues: Array.from({ length: 6 }, () => ({ type, trashed: false })) });

/** Each row is what bars a card has, what makes its issue such a one, whether its card of the repo has steps, and how high it is with one line at most on each side. */
const HEIGHTS: [what: string, made: (one: object) => object, steps: boolean, least: number][] = [
  ["no bar", (one) => one, false, 48],
  ["a step bar", (one) => one, true, 64],
  ["sub-issue bars", (one) => parent(one, "backlog"), false, 64],
  ["sub-issue bars in place of its steps", (one) => parent(one, "completed"), true, 64],
  ["only sub-issues that don't count", (one) => parent(one, "canceled"), false, 48],
  ["a step bar and only sub-issues that don't count", (one) => parent(one, "canceled"), true, 64],
];
for (const [what, made, steps, least] of HEIGHTS) {
  test(`a Dependencies card with ${what} is ${least} high with few lines or none, and as high as its lines need with more than fit`, () => {
    const names = ["1", "2", "3", "4", "5", "6"];
    const heightOf = (lines: number, side: "in" | "out") => {
      const others = names.slice(0, lines);
      const all = [made(issue("X", ...(side === "in" ? others : []))), ...others.map((name) => (side === "in" ? issue(name) : issue(name, "X")))];
      const { cards, free } = graphOf(all, all, "Space/api", WIDE, ({ id }: { id: string }) => steps && id === "X");
      return [...cards, ...free].find(({ issue }) => issue.id === "X")!.height;
    };
    for (const side of ["in", "out"] as const) {
      assert.deepEqual([0, 1, 2, 3, 4, 6].map((lines) => heightOf(lines, side)), [least, least, least, 64, 80, 112], side);
    }
  });
}

test("the cards with no relations are each 16 under the one above them, and none overlap, when some of a row have a bar and some don't", () => {
  const all = [issue("1"), issue("2"), parent(issue("3"), "backlog"), issue("4"), issue("5"), issue("6"), issue("7"), issue("8")];
  const { free, freeTop, height } = graphOf(all, all, "Space/api", WIDE, ({ id }: { id: string }) => ["1", "5", "7"].includes(id)) as unknown as { free: (Box & Card)[]; freeTop: number; height: number };
  const first = freeTop + 28;
  assert.deepEqual(free.map(({ issue: { id }, row, left, top, height }) => [id, row, left, top - first, height]), [
    ["1", 0, 16, 0, 64], ["2", 0, 176, 0, 48], ["3", 0, 336, 0, 64],
    ["4", 1, 16, 80, 48], ["5", 1, 176, 64, 64], ["6", 1, 336, 80, 48],
    ["7", 2, 16, 144, 64], ["8", 2, 176, 144, 48],
  ]);
  free.forEach((one, at) => {
    for (const other of free.slice(at + 1)) {
      assert.ok(one.left !== other.left || one.top + one.height + 16 <= other.top || other.top + other.height + 16 <= one.top, `${one.issue.id} and ${other.issue.id} are apart`);
    }
  });
  assert.equal(height, first + 144 + 64 + 8);
});

test("the cards with no bars are 112 by 48, in columns 160 apart and rows 64 apart, under headings 28 above them, with No relations below the graph", () => {
  const all = [issue("4"), issue("3", "1"), issue("2", "1"), issue("1")];
  const { columns, cards, free, freeTop, width, height } = graphOf(all, all, "Space/api", WIDE);
  const box = ({ issue: { id }, left, top, width: wide, height: high }: any) => [id, left, top, wide, high];
  assert.deepEqual(columns.map(({ heading, left }: any) => [heading, left]), [["Nothing blocks it", 16], ["Waits for 1 step", 176]]);
  assert.deepEqual(cards.map(box), [["3", 176, 36, 112, 48], ["2", 176, 100, 112, 48], ["1", 16, 36, 112, 48]]);
  assert.equal(freeTop, 100 + 48 + 32);
  assert.deepEqual(free.map(box), [["4", 16, freeTop + 28, 112, 48]]);
  assert.deepEqual([width, height], [176 + 112 + 16, freeTop + 28 + 48 + 8]);
});

/** Sub-issues of the status types `types`, none of them trashed. */
const subs = (...types: string[]) => types.map((type) => ({ type, trashed: false }));
const TRASHED = { type: "started", trashed: true };

/** Each row is an issue's sub-issues, or undefined when it has no such field, and how many are done, in progress, not started and all together, or null when it is no parent. */
const COUNTS: [what: string, subIssues: { type: string; trashed: boolean }[] | undefined, counts: [done: number, inProgress: number, notStarted: number, total: number] | null][] = [
  ["one in triage", subs("triage"), [0, 0, 1, 1]],
  ["one in the backlog", subs("backlog"), [0, 0, 1, 1]],
  ["one to do", subs("unstarted"), [0, 0, 1, 1]],
  ["one that is started", subs("started"), [0, 1, 0, 1]],
  ["one that is completed", subs("completed"), [1, 0, 0, 1]],
  ["one that is cancelled", subs("canceled"), null],
  ["one that is a duplicate", subs("duplicate"), null],
  ["one that is trashed", [TRASHED], null],
  ["some of each", [...subs("completed", "canceled", "started", "backlog", "duplicate", "unstarted"), TRASHED], [1, 1, 2, 4]],
  ["only some that don't count", [...subs("canceled", "duplicate"), TRASHED], null],
  ["none", [], null],
  ["no list of them", undefined, null],
];
for (const [what, subIssues, counts] of COUNTS) {
  test(`the sub-issues of an issue with ${what} are counted`, () => {
    const [done, inProgress, notStarted, total] = counts ?? [];
    assert.deepEqual(subIssueCounts({ ...issue("1"), ...(subIssues === undefined ? {} : { subIssues }) }), counts === null ? null : { done, inProgress, notStarted, total });
  });
}

/** Each row is an issue's sub-issues, and how far each one that counts is, in the order of the bars on its card. */
const KINDS: [what: string, subIssues: { type: string; trashed: boolean }[], kinds: string[]][] = [
  ["some of each, mixed", [...subs("backlog", "completed", "canceled", "started"), TRASHED, ...subs("unstarted", "duplicate", "completed", "triage", "started")], ["done", "done", "inProgress", "inProgress", "notStarted", "notStarted", "notStarted"]],
  ["only some that don't count", [...subs("canceled", "duplicate"), TRASHED], []],
];
for (const [what, subIssues, kinds] of KINDS) {
  test(`the sub-issues of an issue with ${what} are in the order done, in progress, not started`, () => {
    assert.deepEqual(subIssueKinds({ ...issue("1"), subIssues }), kinds);
  });
}
