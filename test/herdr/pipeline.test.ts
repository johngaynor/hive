// Starts hive: none
// What the tile Pipeline of the layout hive-v3 shows. How it is drawn is in pipeline-tile.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { factoryToShow, pipelineOf, stoodFor, usedIn } from "../../herdr/mods/hive/pipeline.js";

const MINUTE = 60_000;
const FOLDER = "/hive/factories/main";
const OTHER = "/spaces/acme/factories/text";
const STEPS = ["plan", "build", "review", "pr"];
/** A factory that starts at plan, or at research or fast with a label, and in which build goes to audit with another. Only audit leads to report, with no label. */
const GRAPH = {
  steps: ["research", "plan", "build", "audit", "report", "review", "fast", "pr"].map((name) => ({ name })),
  starts: [{ step: "research", label: "Flow/research" }, { step: "fast", label: "Flow/fast" }, { step: "plan" }],
  edges: [
    { from: "research", to: "plan" },
    { from: "plan", to: "build" },
    { from: "build", to: "audit", label: "Flow/audit" },
    { from: "build", to: "review" },
    { from: "audit", to: "report" },
    { from: "report", to: "review" },
    { from: "review", to: "build", when: "Something must be fixed." },
    { from: "review", to: "pr" },
    { from: "fast", to: "pr" },
    { from: "pr", to: "end" },
  ],
};

/** A card, as the panel shows it, on the step `at` of `steps`. */
const card = (name: string, status: string, at: number, more: object = {}) => ({ id: null, name, status, at, steps: STEPS, factory: FOLDER as string | null, since: 0, ...more });
type Card = ReturnType<typeof card>;

/** Each column as its step and the names of its cards. */
const columnsOf = (cards: Card[], graph: typeof GRAPH | null = GRAPH) => pipelineOf(cards, FOLDER, graph).columns.map(({ step, cards }) => [step, cards.map(({ name }) => name)]);

test("the columns are in the factory's order, with a card of each status on its step, those that need you first and then the others, each the oldest first, and no finished one", () => {
  const cards = [
    card("working-new", "Working", 1, { since: 90 }),
    card("no-pr", "No PR", 4, { since: 70 }),
    card("stuck", "Stuck", 1, { since: 60 }),
    card("on-pr", "On PR", 4, { since: 10 }),
    card("working-old", "Working", 1, { since: 20 }),
    card("asking", "Asking", 1, { since: 50 }),
    card("see-pr", "See PR", 4, { since: 80 }),
    card("finished", "Finished", 4, { since: 5 }),
    card("approve", "Approve?", 1, { since: 55 }),
  ];
  const { under, needs, unplaced, columns, pile } = pipelineOf(cards, FOLDER, GRAPH);
  assert.deepEqual([under, needs, unplaced], [8, 5, []]);
  assert.deepEqual(columns.map(({ step, needs, cards }) => [step, needs, cards.map(({ name }) => name)]), [
    ["plan", 0, []],
    ["build", 3, ["asking", "approve", "stuck", "working-old", "working-new"]],
    ["review", 0, []],
    ["pr", 2, ["no-pr", "see-pr", "on-pr"]],
  ]);
  assert.deepEqual(pile, { step: "build", count: 5 });
});

const EMPTY = [["plan", []], ["build", []], ["review", []], ["pr", []]];
/** The columns with these cards in them, by the step. */
const having = (on: Record<string, string[]>) => EMPTY.map(([step]) => [step, on[step as string] ?? []]);
/** Each row is a card, the columns, how many cards are under way, and the names of those with no column. One past all its steps is in the test above. */
const PLACES: [what: string, card: Card, columns: unknown[], under: number, unplaced: string[]][] = [
  ["on a step that only a start's label leads to gives that step a column in its place", card("a", "Working", 0, { steps: ["research", ...STEPS] }), [["research", ["a"]], ...EMPTY], 1, []],
  ["on a step that only an edge's label leads to gives that step a column in its place", card("a", "Working", 2, { steps: ["plan", "build", "audit", "report", "review", "pr"] }), [...EMPTY.slice(0, 2), ["audit", ["a"]], ...EMPTY.slice(2)], 1, []],
  ["past fewer steps than the factory has is in the column of its own last one", card("a", "No PR", 2, { steps: ["plan", "build"] }), having({ build: ["a"] }), 1, []],
  ["on a step that the factory no longer has is in a column after the others", card("a", "Working", 1, { steps: ["plan", "qa", "pr"] }), [...EMPTY, ["qa", ["a"]]], 1, []],
  ["of another factory is in no column and no count", card("a", "Working", 0, { factory: OTHER }), EMPTY, 0, []],
  ["with no steps is counted, and given as one with no column", card("a", "Stuck", 0, { steps: [] }), EMPTY, 1, ["a"]],
];
for (const [what, one, columns, under, unplaced] of PLACES) {
  test(`a card ${what}`, () => {
    const found = pipelineOf([one], FOLDER, GRAPH);
    assert.deepEqual(columnsOf([one]), columns);
    assert.deepEqual([found.under, found.unplaced.map(({ name }) => name)], [under, unplaced]);
  });
}

test("cards of no factory, since they have no run or it can't be read, are in no column and no count, also when no factory shows", () => {
  const cards = [card("cut-off", "Stuck", 0, { factory: null, steps: [] }), card("unread", "Working", 0, { factory: null, steps: [] })];
  for (const folder of [FOLDER, null]) assert.deepEqual(pipelineOf(cards, folder, null), { under: 0, needs: 0, unplaced: [], columns: [], pile: null });
});

test("with no graph, the columns are the steps that the factory's cards have, each in its place", () => {
  const cards = [
    card("fast", "Working", 0, { steps: ["fast", "pr"] }),
    card("a", "Working", 1),
    card("audited", "Working", 2, { steps: ["plan", "build", "audit", "pr"] }),
    card("other", "Working", 0, { factory: OTHER, steps: ["write"] }),
    card("finished", "Finished", 1, { steps: ["gone"] }),
  ];
  assert.deepEqual(columnsOf(cards, null), [["fast", ["fast"]], ["plan", []], ["build", ["a"]], ["audit", ["audited"]], ["review", []], ["pr", []]]);
  assert.deepEqual(columnsOf([], null), []);
});

/** Each row is how many cards are on plan, build and review, and where they pile up. */
const PILES: [counts: number[], pile: object | null][] = [
  [[0, 0, 0], null],
  [[0, 2, 1], null],
  [[0, 3, 2], { step: "build", count: 3 }],
  [[3, 3, 1], null],
  [[3, 3, 4], { step: "review", count: 4 }],
];
for (const [counts, pile] of PILES) {
  test(`with ${counts.join(", ")} cards on the steps, they pile up ${pile === null ? "nowhere" : "on one"}`, () => {
    const cards = counts.flatMap((count, at) => Array.from({ length: count }, (_, i) => card(`${at}-${i}`, "Working", at)));
    assert.deepEqual(pipelineOf(cards, FOLDER, GRAPH).pile, pile);
  });
}

const DAY = 24 * 60;
/** Each row is how many minutes a card has stood so, and how the tile says it. A `since` can be a little later than now. */
const TIMES: [minutes: number, said: string][] = [[-5, "0m"], [0.9, "0m"], [22, "22m"], [59.9, "59m"], [60, "1h 00m"], [65, "1h 05m"], [DAY - 1, "23h 59m"], [DAY, "1d"], [2 * DAY + 90, "2d"]];
test("a time is in minutes under an hour, in hours and two digits of minutes under a day, and else in days", () => {
  const now = 10 * DAY * MINUTE;
  assert.deepEqual(TIMES.map(([minutes]) => [minutes, stoodFor(now - minutes * MINUTE, now)]), TIMES);
});

const working = (factory: string | null, count: number) => Array.from({ length: count }, (_, i) => card(`${factory}-${i}`, "Working", 0, { factory }));
const finished = (factory: string, count: number) => working(factory, count).map((one) => ({ ...one, status: "Finished" }));
/** Each row is the cards, the factories that the space uses, the one that showed last, whether these are surely all the cards and factories, and the one that shows. */
const SHOWN: [what: string, cards: Card[], used: string[], kept: string | null, sure: boolean, shows: string | null][] = [
  ["the one with the most cards under way", [...working(FOLDER, 1), ...working(OTHER, 2)], [FOLDER, OTHER], null, true, OTHER],
  ["finished cards counting for nothing", [...working(FOLDER, 1), ...finished(OTHER, 2)], [FOLDER, OTHER], null, true, FOLDER],
  ["the first by the folder's name, and not by its path, on a tie", [...working("/a/docs", 1), ...working("/z/default", 1)], [], null, true, "/z/default"],
  ["the first by its path when the names are the same too", [], ["/z/default", "/a/default"], null, true, "/a/default"],
  ["one that only a card has", working(OTHER, 1), [FOLDER], null, true, OTHER],
  ["the first that the space uses with no card", [], [OTHER, FOLDER], null, true, FOLDER],
  ["one of the cards while the factories aren't known", working(OTHER, 1), [], null, false, OTHER],
  ["none with no card while the factories aren't known", [], [], null, false, null],
  ["none for cards with no run", working(null, 2), [], null, true, null],
  ["the one kept, though another has more cards by now", [...working(FOLDER, 1), ...working(OTHER, 2)], [], FOLDER, true, FOLDER],
  ["the one kept that the space uses, though only another has cards by now", working(OTHER, 1), [FOLDER, OTHER], FOLDER, true, FOLDER],
  ["another once the one kept is neither used nor a card's", working(OTHER, 1), [OTHER], FOLDER, true, OTHER],
  ["the one kept while something isn't known, though another has the cards", working(OTHER, 1), [OTHER], FOLDER, false, FOLDER],
];
for (const [what, cards, used, kept, sure, shows] of SHOWN) {
  test(`the factory that shows is ${what}`, () => assert.equal(factoryToShow(cards, used, kept, sure), shows));
}

test("a space uses its factory and those of its repos, and these aren't all when one can't be told, nor for a space that isn't there or isn't known, nor before the spaces are read", () => {
  const acme = { name: "acme", uses: { folder: FOLDER }, repos: [{ name: "docs", uses: { folder: OTHER } }] };
  const spaces: { name: string; uses?: { folder: string }; repos?: { name: string; uses?: { folder: string }; problem?: string }[]; problem?: string }[] = [
    acme,
    { name: "alone", uses: { folder: FOLDER }, problem: "Its factory can't be used" },
    { ...acme, name: "partly", repos: [...acme.repos, { name: "gone", problem: "It isn't there" }] },
    { name: "broken", problem: "Its hive.yaml can't be read" },
  ];
  assert.deepEqual(["acme", "alone", "partly", "broken", "gone", null].map((name) => usedIn(spaces, name)), [
    { folders: [FOLDER, OTHER], all: true },
    { folders: [FOLDER], all: true },
    { folders: [FOLDER, OTHER], all: false },
    { folders: [], all: false },
    { folders: [], all: false },
    { folders: [], all: false },
  ]);
  assert.deepEqual(usedIn(null, "acme"), { folders: [], all: false });
});
