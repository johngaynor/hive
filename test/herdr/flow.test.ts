import assert from "node:assert/strict";
import { test } from "node:test";
import { CARD_H, cardsOnSteps, layoutOf } from "../../herdr/mods/hive/flow.js";
import { END, graphOf, readFactory } from "../../src/factory/factory.ts";

/** A step of a made-up graph, with nothing but its name that the layout reads. */
const step = (name: string) => ({ name, agent: "foreman", main: true, model: "", web: false, may: "change", card: "", gates: [] });
/** A graph of `names`, that starts at the first, and has `edges` as `from>to`. */
const graph = (names: string[], edges: string[]) => ({
  name: "made",
  steps: names.map(step),
  starts: [{ step: names[0]! }],
  edges: edges.map((edge) => {
    const [from, to] = edge.split(">");
    return { from: from!, to: to! };
  }),
});

/** Each row is a shape of factory, the column of each step and of the end, each edge from a step as `from>to kind lane`, and the chips, or null. */
const SHAPES: [what: string, graph: any, columns: Record<string, number>, edges: string[], chips: Record<string, { to: string; when?: string; label?: string }[]> | null][] = [
  [
    "the test factory",
    graphOf(readFactory("test/fixture/factory")),
    { research: 1, fast: 1, plan: 2, build: 3, review: 4, qa: 5, pr: 6, [END]: 7 },
    [
      "start>research straight 0 [Flow/research]",
      "start>fast straight 0 [Flow/fast]",
      "start>plan over 0",
      "research>plan straight 0: The human approved something.",
      "research>end over 1: The human approved nothing.",
      "fast>pr over 2",
      "plan>build straight 0",
      "build>review straight 0",
      "review>qa straight 0: Nothing must be fixed.",
      "review>build back 0: Something must be fixed.",
      "qa>pr straight 0: Every item that shows in the app was seen to work, or there was nothing to try.",
      "qa>build back 1: An item didn't work.",
      "pr>end straight 0: The pull request is open and has all of the work.",
      "pr>review back 2: You settled a conflict, fixed a failed check or made the changes of the human's review, and have not pushed it.",
    ],
    null,
  ],
  [
    "two steps at the same distance",
    graph(["a", "c", "b", "d"], ["a>b", "a>c", "b>d", "c>d", "d>end"]),
    { a: 1, c: 2, b: 2, d: 3, [END]: 4 },
    ["start>a straight 0", "a>b straight 0", "a>c straight 0", "c>d straight 0", "b>d straight 0", "d>end straight 0"],
    null,
  ],
  [
    "a step with a back edge to itself",
    graph(["a", "b"], ["a>a", "a>b", "b>a", "b>end"]),
    { a: 1, b: 2, [END]: 3 },
    ["start>a straight 0", "a>b straight 0", "b>end straight 0"],
    { a: [{ to: "a" }], b: [{ to: "a" }] },
  ],
  [
    "four back edges that overlap",
    graph(["a", "b", "c", "d", "e"], ["a>b", "b>c", "c>d", "d>e", "e>a", "e>b", "e>c", "e>d", "e>end"]),
    { a: 1, b: 2, c: 3, d: 4, e: 5, [END]: 6 },
    ["start>a straight 0", "a>b straight 0", "b>c straight 0", "c>d straight 0", "d>e straight 0", "e>end straight 0"],
    { e: [{ to: "a" }, { to: "b" }, { to: "c" }, { to: "d" }] },
  ],
  [
    "a label on an edge between two steps, and on one back",
    { ...graph(["a", "b", "c"], []), edges: [{ from: "a", to: "b", label: "Flow/fast", when: "It is clear." }, { from: "a", to: "c" }, { from: "b", to: "c" }, { from: "c", to: "b", label: "Flow/fast" }, { from: "c", to: "end" }] },
    { a: 1, b: 2, c: 3, [END]: 4 },
    ["start>a straight 0", "a>b straight 0 [Flow/fast]: It is clear.", "a>c over 0", "b>c straight 0", "c>end straight 0", "c>b back 0 [Flow/fast]"],
    null,
  ],
  [
    "a label on an edge back that is a chip",
    { ...graph(["a"], []), edges: [{ from: "a", to: "a", label: "Flow/fast", when: "It fails." }, { from: "a", to: "end" }] },
    { a: 1, [END]: 2 },
    ["start>a straight 0", "a>end straight 0"],
    { a: [{ to: "a", label: "Flow/fast", when: "It fails." }] },
  ],
];
for (const [what, shape, columns, edges, chips] of SHAPES) {
  test(`the flowchart of ${what} has each step in its column, and each edge of its kind in its lane`, () => {
    const layout = layoutOf(shape);
    const found = Object.fromEntries([...layout.boxes.map(({ name, column }) => [name, column]), [END, layout.end.column]]);
    assert.deepEqual(found, columns);
    assert.equal(layout.start.column, 0);
    assert.deepEqual(layout.boxes.map(({ name }) => name), shape.steps.map(({ name }: { name: string }) => name), "the boxes are in the factory's order");
    const order = (name: string) => (name === "start" ? -1 : shape.steps.findIndex((each: { name: string }) => each.name === name));
    const sorted = [...layout.edges].sort((x, y) => order(x.from) - order(y.from));
    assert.deepEqual(sorted.map(({ from, to, kind, lane, label, when }) => `${from}>${to} ${kind} ${lane}${label === undefined ? "" : ` [${label}]`}${when === undefined ? "" : `: ${when}`}`), edges);
    assert.deepEqual(layout.chips, chips);
    // Boxes of a column go down in the factory's order, and each edge has a path and a head.
    for (const [i, box] of layout.boxes.entries()) {
      for (const other of layout.boxes.slice(i + 1)) if (other.column === box.column) assert.ok(other.y > box.y, `${other.name} is below ${box.name}`);
    }
    for (const edge of layout.edges) {
      assert.ok(edge.points.length >= 2 && edge.head.length === 3, `${edge.from}>${edge.to} is drawn`);
      if (edge.when !== undefined || edge.label !== undefined) assert.ok(edge.labelAt.w > 0, `${edge.from}>${edge.to} has room for its words`);
    }
    // Back edges go under the boxes, and those over them over the boxes.
    const top = Math.min(...layout.boxes.map(({ y }) => y));
    const bottom = Math.max(...layout.boxes.map(({ y, h }) => y + h));
    for (const { kind, points } of layout.edges) {
      if (kind === "back") assert.ok(points.some(([, y]) => y > bottom));
      if (kind === "over") assert.ok(points.some(([, y]) => y < top));
    }
  });

  test(`the flowchart of ${what} with cards on it has each box a row of cards taller, in the same place, and without them is as before`, () => {
    const before = layoutOf(shape);
    assert.deepEqual(layoutOf(shape, {}), before);
    assert.deepEqual(layoutOf(shape, { cards: false }), before);
    const taller = layoutOf(shape, { cards: true });
    assert.deepEqual(taller.boxes.map(({ name, column, x, w, h }) => [name, column, x, w, h]), before.boxes.map(({ name, column, x, w, h }) => [name, column, x, w, h + CARD_H]));
    assert.equal(taller.width, before.width);
  });
}

const DEFAULT_STEPS = ["plan", "build", "review", "qa", "pr"];
const FOLDER = "/hive/factories/default";
/** A card as the panel has it, with what cardsOnSteps reads. */
const card = (name: string, at: number, factory: string | null = FOLDER, steps = DEFAULT_STEPS) => ({ name, at, factory, steps });

/** Each row is the cards, and the names of those on each step of hive's default, as drawn from FOLDER. */
const ON_STEPS: [what: string, cards: ReturnType<typeof card>[], on: Record<string, string[]>][] = [
  ["on a step is on that step, in the order the cards come", [card("b", 1), card("a", 0), card("c", 1)], { plan: ["a"], build: ["b", "c"] }],
  ["of another folder is on no step", [card("a", 0, "/elsewhere/factories/default")], {}],
  ["with no run, so no factory, is on no step", [card("a", 0, null, [])], {}],
  ["past all its steps is on no step", [card("a", DEFAULT_STEPS.length)], {}],
  ["that skips a step that only a label leads to is on the step of its name", [card("a", 0, FOLDER, ["plan", "build"]), card("b", 1, FOLDER, ["plan", "build"])], { plan: ["a"], build: ["b"] }],
];
for (const [what, cards, on] of ON_STEPS) {
  test(`a card ${what}`, () => {
    const found = cardsOnSteps(cards, FOLDER, ["research", ...DEFAULT_STEPS]);
    assert.deepEqual(Object.fromEntries(Object.entries(found).map(([step, each]) => [step, each.map(({ name }) => name)])), on);
  });
}
