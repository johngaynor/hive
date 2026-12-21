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

type Box = { left: number; top: number; width: number; height: number };
type Link = { from: string; to: string; segments: Box[]; end: { left: number; top: number } };

/** How long the stretch is that two ranges share, or 0 or less when they share none. */
const shared = (a1: number, a2: number, b1: number, b2: number) => Math.min(a2, b2) - Math.max(a1, b1);
/** Whether two boxes have some room in common, more than an edge. */
const overlap = (a: Box, b: Box) => shared(a.left, a.left + a.width, b.left, b.left + b.width) > 0 && shared(a.top, a.top + a.height, b.top, b.top + b.height) > 0;
const horizontal = ({ height }: Box) => height === 2;

/** The design's sample issues, API-12 to API-23, in the order of its columns from the top, each with what blocks it. API-21, API-22 and API-23 have no relations. */
const DESIGN = [
  issue("13"), issue("12"), issue("14"),
  issue("19", "13"), issue("15", "12"), issue("16", "12", "14"),
  issue("17", "15", "16"), issue("18", "16"),
  issue("20", "17", "18"),
  issue("21"), issue("22"), issue("23"),
];

/** Each row is the team's whole list, the ids of those that the search finds, or null for no search, and the relations that have a connector, each as blocker>blocked. */
const LINKS: [what: string, all: object[], finds: string[] | null, links: string[]][] = [
  ["one that blocks three has a line to each", [issue("4", "1"), issue("3", "1"), issue("2", "1"), issue("1")], null, ["1>4", "1>3", "1>2"]],
  ["one that four block has a line from each, and grows to fit them", [issue("5", "4", "3", "2", "1"), issue("4"), issue("3"), issue("2"), issue("1")], null, ["4>5", "3>5", "2>5", "1>5"]],
  ["a relation that skips a column crosses it under its cards", [issue("3", "2", "1"), issue("2", "1"), issue("1")], null, ["2>3", "1>3", "1>2"]],
  ["two relations that cross keep apart", [issue("D", "B"), issue("C", "A"), issue("A"), issue("B")], null, ["B>D", "A>C"]],
  ["a loop of two goes round below the cards", [issue("2", "1"), issue("1", "2")], null, ["1>2", "2>1"]],
  ["a loop of three goes round below the cards, back over two columns", [issue("3", "2"), issue("2", "1"), issue("1", "3")], null, ["2>3", "1>2", "3>1"]],
  ["another space's blocker has a line too", [issue("3", "2"), web("2")], null, ["2>3"]],
  ["the design's sample issues", DESIGN, null, ["13>19", "12>15", "12>16", "14>16", "15>17", "16>17", "16>18", "17>20", "18>20"]],
  ["a search that hides one end leaves that relation out", [issue("3", "2", "1"), issue("2", "1"), issue("1")], ["3", "2"], ["2>3"]],
];
for (const [what, all, finds, expected] of LINKS) {
  test(`in the Dependencies tab, ${what}, each line on its own, from the blocker's right edge into the blocked card's left`, () => {
    const own = all.filter(({ labels }: any) => labels.includes("Space/api"));
    const found = finds === null ? own : own.filter(({ id }: any) => finds.includes(id));
    const { cards, free, links } = graphOf(found, all, "Space/api", WIDE) as { cards: (Box & Card)[]; free: (Box & Card)[]; links: Link[] };
    assert.deepEqual(links.map(({ from, to }) => `${from}>${to}`), expected);
    const boxes = [...cards, ...free];
    const card = (id: string) => cards.find(({ issue }) => issue.id === id)!;
    const ports = new Map<string, number[]>();
    const port = (key: string, y: number) => ports.set(key, [...(ports.get(key) ?? []), y]);

    for (const { from, to, segments, end } of links) {
      const [blocker, blocked] = [card(from), card(to)];
      const name = `${from}>${to}`;
      assert.ok(segments.every((box) => (box.width === 2 && box.height > 2) || (box.height === 2 && box.width > 2)), `${name} is only thin boxes`);
      segments.slice(1).forEach((box, at) => {
        assert.notEqual(horizontal(box), horizontal(segments[at]!), `${name} turns at each joint`);
        assert.ok(overlap(box, segments[at]!), `${name} is joined end to end`);
      });
      const [first, last] = [segments[0]!, segments.at(-1)!];
      assert.ok(horizontal(first) && first.left === blocker.left + blocker.width, `${name} leaves the blocker's right edge`);
      assert.ok(horizontal(last) && last.left + last.width === blocked.left, `${name} comes into the blocked card's left edge`);
      assert.deepEqual(end, { left: blocked.left - 6, top: last.top + 1 - 3 }, `${name} ends in a square against the blocked card, on its line`);
      port(`${from} right`, first.top + 1);
      port(`${to} left`, last.top + 1);
      for (const box of [...segments, { ...end, width: 6, height: 6 }]) {
        assert.ok(boxes.every((one) => !overlap(box, one)), `${name} goes through no card`);
      }
    }
    for (const [edge, ys] of ports) {
      const { top, height } = card(edge.split(" ")[0]!);
      assert.equal(new Set(ys).size, ys.length, `the ports on ${edge} are each at a height of its own`);
      assert.ok(ys.every((y) => (y - top) % 16 === 0 && y >= top + 16 && y <= top + height - 16), `the ports on ${edge} are 16 apart, and the card is tall enough for them`);
    }
    links.forEach((one, at) => {
      for (const other of links.slice(at + 1)) {
        for (const a of one.segments) {
          for (const b of other.segments) {
            const same = horizontal(a) === horizontal(b) && (horizontal(a) ? a.top === b.top && shared(a.left, a.left + a.width, b.left, b.left + b.width) > 0 : a.left === b.left && shared(a.top, a.top + a.height, b.top, b.top + b.height) > 0);
            assert.ok(!same, `${one.from}>${one.to} and ${other.from}>${other.to} share no stretch of line`);
          }
        }
      }
    });
  });
}

test("the cards are 112 by 48, in columns 160 apart and rows 64 apart, under headings 28 above them, with No relations below the graph", () => {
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
