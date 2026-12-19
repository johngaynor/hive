import assert from "node:assert/strict";
import { test } from "node:test";
import { graphOf } from "../herdr/mods/hive/graph.js";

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
