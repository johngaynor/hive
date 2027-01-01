// Starts hive: none
// What the tile Pipeline of the layout hive-v3 shows. How it is drawn is in pipeline-tile.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cardsOfRepo, factoriesOf, factoryToShow, mergedToday, pipelineOf, repoToShow, reposOf, stoodFor, timesOf, todoOf, usedIn, usedInEach } from "../../herdr/mods/hive/pipeline.js";
import { plain as drawnPlain } from "../../herdr/mods/hive/plain.js";
import { plain } from "../../src/plain.ts";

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
  ["the one with the most cards, and not the first by name or one that the space uses, once the one kept is gone", [...working(FOLDER, 1), ...working(OTHER, 2)], [FOLDER], "/z/gone", true, OTHER],
  ["the one kept while something isn't known, though another has the cards", working(OTHER, 1), [OTHER], FOLDER, false, FOLDER],
];
for (const [what, cards, used, kept, sure, shows] of SHOWN) {
  test(`the factory that shows is ${what}`, () => assert.equal(factoryToShow(cards, used, kept, sure), shows));
}

/** Each row is the cards, the factories that the space uses, the one that shows, and the folders and names of those to choose from. */
const CHOICES: [what: string, cards: Card[], used: string[], shows: string | null, choices: [folder: string, name: string][]][] = [
  ["those that the space uses and those that only a card has, by name and not by path", working("/z/docs", 1), [OTHER, FOLDER], FOLDER, [["/z/docs", "docs"], [FOLDER, "main"], [OTHER, "text"]]],
  ["one that the space uses twice and a card has only once", working(FOLDER, 2), [FOLDER, FOLDER], FOLDER, [[FOLDER, "main"]]],
  ["not that of a finished card, nor any for a card of none", [...finished(OTHER, 1), ...working(null, 1)], [FOLDER], FOLDER, [[FOLDER, "main"]]],
  ["two of the same name, by path", working("/z/default", 1), ["/a/default"], "/a/default", [["/a/default", "default"], ["/z/default", "default"]]],
  ["the one that shows too, though neither the space nor a card is known to have it", working(OTHER, 1), [], FOLDER, [[FOLDER, "main"], [OTHER, "text"]]],
  ["none when none shows", [], [], null, []],
];
for (const [what, cards, used, shows, choices] of CHOICES) {
  test(`the factories to choose from are ${what}`, () => assert.deepEqual(factoriesOf(cards, used, shows).map(({ folder, name }) => [folder, name]), choices));
}

test("the panel's signs for control characters are those that hive prints", () => {
  const all = Array.from({ length: 0x100 }, (_, code) => `a${String.fromCharCode(code)}b`).join("") + "\r\n␛é🐝";
  assert.equal(drawnPlain(all), plain(all));
});

const API = { name: "api", folder: "/code/api" };
const WEB = { name: "web", folder: "/code/web" };
/** Each row is the repos as the panel read them, the one picked, those to choose from and the one that shows, which is null for all. */
const REPOS: [what: string, repos: { name: string; folder: string }[] | null | undefined, picked: string | null, choices: string[], shows: string | null][] = [
  ["no repos read yet", undefined, "web", [], null],
  ["no list of them, as outside a space with several", null, "web", [], null],
  ["one repo", [WEB], "web", [], null],
  ["several and no pick", [API, WEB], null, ["api", "web"], null],
  ["several and one of them picked", [API, WEB], "web", ["api", "web"], "web"],
  ["several and a pick that is gone", [API, WEB], "docs", ["api", "web"], null],
];
for (const [what, repos, picked, choices, shows] of REPOS) {
  test(`with ${what}, there are ${choices.length} repos to choose from, and ${shows ?? "all"} shows`, () => {
    assert.deepEqual(reposOf(repos), choices);
    assert.equal(repoToShow(reposOf(repos), picked), shows);
  });
}

test("the counts and the columns are of the cards of the picked factory in the picked repo, or in all of them", () => {
  const cards = [
    card("api-main", "Working", 0, { repo: "api" }),
    card("web-main", "Asking", 1, { repo: "web" }),
    card("api-text", "Working", 1, { repo: "api", factory: OTHER }),
    card("web-text", "Stuck", 1, { repo: "web", factory: OTHER }),
  ];
  const shownOf = (folder: string, repo: string | null) => {
    const { under, needs, columns } = pipelineOf(cardsOfRepo(cards, repo), folder, GRAPH);
    return [under, needs, Object.fromEntries(columns.filter(({ cards }) => cards.length > 0).map(({ step, cards }) => [step, cards.map(({ name }) => name)]))];
  };
  assert.deepEqual(shownOf(FOLDER, null), [2, 1, { plan: ["api-main"], build: ["web-main"] }]);
  assert.deepEqual(shownOf(FOLDER, "web"), [1, 1, { build: ["web-main"] }]);
  assert.deepEqual(shownOf(OTHER, null), [2, 1, { build: ["web-text", "api-text"] }]);
  assert.deepEqual(shownOf(OTHER, "api"), [1, 0, { build: ["api-text"] }]);
});

const HOUR = 60 * MINUTE;
const WEEK = 7 * 24 * HOUR;
/** Noon by the local time, so that the hours before and after it are of the same day in every time zone. */
const NOON = new Date(2026, 11, 23, 12).getTime();
/** A line of a log, so long before noon. */
const line = (step: string, seconds: number, { ago = HOUR, event = "done", repo = "/code/api" } = {}) => ({ repo, time: new Date(NOON - ago).toISOString(), step, event, seconds });

/** Each row is the lines of the logs, the picked repo, and the median and the bar of each step that has them. */
const MEDIANS: [what: string, lines: ReturnType<typeof line>[], repo: string | null, times: [string, number, number][]][] = [
  ["of an odd number of lines is the middle one", [line("plan", 900), line("plan", 60), line("plan", 300)], null, [["plan", 300, 100]]],
  ["of an even number of lines is the mean of the two in the middle", [line("plan", 400), line("plan", 60), line("plan", 200), line("plan", 9000)], null, [["plan", 300, 100]]],
  ["is on a bar as long as its share of the largest, and a step with no line has none", [line("plan", 300), line("build", 1200), line("pr", 60)], null, [["plan", 300, 25], ["build", 1200, 100], ["pr", 60, 5]]],
  ["counts a step that asked or failed, and not one that crashed or was killed", [line("plan", 100, { event: "needs-human" }), line("plan", 300, { event: "failed" }), ...["crashed", "killed"].map((event) => line("plan", 9000, { event }))], null, [["plan", 200, 100]]],
  ["counts no line older than 7 days", [line("plan", 9000, { ago: WEEK + MINUTE }), line("plan", 100, { ago: WEEK - MINUTE }), line("build", 50, { ago: 2 * WEEK })], null, [["plan", 100, 100]]],
  ["is of the picked repo alone", [line("plan", 100), line("plan", 500, { repo: "/code/web" }), line("build", 1000)], "/code/web", [["plan", 500, 100]]],
  ["of a step that has no column makes no other bar shorter", [line("plan", 100), line("write", 9000)], null, [["plan", 100, 100]]],
  ["of no time at all has a bar of no length", [line("plan", 0), line("build", 0)], null, [["plan", 0, 0], ["build", 0, 0]]],
];
for (const [what, lines, repo, times] of MEDIANS) {
  test(`the median of a step ${what}`, () => {
    assert.deepEqual([...timesOf(STEPS, lines, repo, NOON)].map(([step, { median, share }]) => [step, median, share]), times);
  });
}

test("the cards merged today are those since midnight by the local time, the newest first, of the picked factory and repo, and those that name no factory are of each", () => {
  const midnight = new Date(2026, 11, 23).getTime();
  const merge = (name: string, time: number, repo: string, factory?: string) => ({ repo, time: new Date(time).toISOString(), title: `About ${name}`, name, ...(factory !== undefined && { factory }) });
  const merges = [
    merge("yesterday", midnight - 1000, "/code/api", FOLDER),
    merge("first", midnight, "/code/api", FOLDER),
    merge("newest", NOON - MINUTE, "/code/web", FOLDER),
    merge("text", NOON - HOUR, "/code/api", OTHER),
    merge("old-hive", NOON - 2 * HOUR, "/code/api"),
  ];
  const namesOf = (folder: string | null, repo: string | null, now = NOON) => mergedToday(merges, folder, repo, now).map(({ name }) => name);
  assert.deepEqual(namesOf(FOLDER, null), ["newest", "old-hive", "first"]);
  assert.deepEqual(namesOf(OTHER, null), ["text", "old-hive"]);
  assert.deepEqual(namesOf(FOLDER, "/code/api"), ["old-hive", "first"]);
  assert.deepEqual(namesOf(null, null), ["newest", "text", "old-hive", "first"], "no factory can be told");
  assert.deepEqual(namesOf(FOLDER, null, new Date(2026, 11, 24).getTime()), [], "the next day has begun");
});

const TODO = { name: "Todo", type: "unstarted", position: 1 };
const READY = { name: "Ready", type: "unstarted", position: 2 };
const STARTED = { name: "In Progress", type: "started", position: 3 };
const BACKLOG = { name: "Backlog", type: "backlog", position: 0 };
/** An open issue as issues.ts gives it, which the issues `blockers` block, open or closed. */
const issue = (id: string, state: typeof TODO, blockers: string[] = [], more: object = {}) => ({ id, identifier: `LAB-${id}`, title: `About ${id}`, state, parent: null as { id: string } | null, labels: ["Space/acme"], blockers: blockers.map((id) => ({ id })), ...more });
/** The issues as `state` of issues.js gives them: the space's own as `list`, and those with the ones of another space as `all`. */
const read = (list: ReturnType<typeof issue>[], repos: { name: string; links: string[] }[] | null = null, others: ReturnType<typeof issue>[] = []) => ({ list, all: [...others, ...list], repos, problem: null, unread: [] });

test("the issues that wait to start are those in a status of the type unstarted, in the order of the Issues list, each with the first open issue that blocks it", () => {
  const list = [
    issue("9", READY),
    issue("8", TODO, ["closed", "3", "9"]),
    issue("7", BACKLOG),
    issue("6", TODO, ["closed"]),
    issue("5", TODO, ["elsewhere"]),
    issue("4", TODO, [], { parent: { id: "3" } }),
    issue("3", STARTED),
  ];
  const { known, issues } = todoOf(read(list, null, [issue("elsewhere", TODO, [], { labels: ["Space/web"] })]), null); // It would be in the column too, but for its space.
  assert.equal(known, true);
  assert.deepEqual(issues, [
    { id: "4", name: "LAB-4", title: "About 4", status: "Todo", waitsFor: null }, // Under its parent, which is started.
    { id: "8", name: "LAB-8", title: "About 8", status: "Todo", waitsFor: "LAB-3" },
    { id: "6", name: "LAB-6", title: "About 6", status: "Todo", waitsFor: null },
    { id: "5", name: "LAB-5", title: "About 5", status: "Todo", waitsFor: "LAB-elsewhere" },
    { id: "9", name: "LAB-9", title: "About 9", status: "Ready", waitsFor: null },
  ]);
});

/** Each row is the repo that is picked, or null for all, and the issues that wait to start there. */
const WAITING: [repo: string | null, ids: string[]][] = [[null, ["5", "4", "3", "2", "1"]], ["api", ["5", "3"]], ["web", ["4", "1"]], ["docs", []]];
for (const [repo, ids] of WAITING) {
  test(`with ${repo ?? "all repos"} picked, the issues that wait to start are ${ids.length} of 5`, () => {
    const labelled = (id: string, ...labels: string[]) => issue(id, TODO, [], { labels });
    // api is linked as api-too as well, and 2, which has no label of a repo, is the parent of 1.
    const list = [labelled("5", "Repo/api"), labelled("4", "Repo/web"), labelled("3", "Repo/api-too"), labelled("2"), { ...labelled("1", "Repo/web"), parent: { id: "2" } }];
    const repos = [{ name: "api", links: ["api", "api-too"] }, { name: "web", links: ["web"] }, { name: "docs", links: ["docs"] }];
    assert.deepEqual(todoOf(read(list, repos), repo).issues.map(({ id }) => id), ids);
  });
}

/** Each row is a repo of ALL, and the issues of every space that wait to start there. */
const WAITING_IN_ALL: [what: string, repo: { hiveSpace: string | null; links: string[] | null }, ids: string[]][] = [
  ["that is its space's only one has all of that space's issues", { hiveSpace: "acme", links: null }, ["5", "4", "3"]],
  ["with a second name in its space has the issues with either", { hiveSpace: "acme", links: ["docs", "guide"] }, ["5", "4"]],
  ["of the same name in another space has that space's", { hiveSpace: "beta", links: ["docs"] }, ["2"]],
  ["of no hive space has none", { hiveSpace: null, links: null }, []],
];
for (const [what, repo, ids] of WAITING_IN_ALL) {
  test(`in ALL, a repo ${what}`, () => {
    const labelled = (id: string, ...labels: string[]) => issue(id, TODO, [], { labels });
    const list = [labelled("5", "Space/acme", "Repo/docs"), labelled("4", "Space/acme", "Repo/guide"), labelled("3", "Space/acme"), labelled("2", "Space/beta", "Repo/docs"), labelled("1")];
    const at = { ...read(list), every: true };
    assert.deepEqual(todoOf(at, { repo: "docs", herdrSpace: "s1", ...repo }).issues.map(({ id }) => id), ids);
    assert.deepEqual(todoOf(at, null).issues.map(({ id, space }) => [id, space]), [["5", "acme"], ["4", "acme"], ["3", "acme"], ["2", "beta"], ["1", null]]);
  });
}

type Named = { uses?: { folder: string }; problem?: string; unsure?: true };
const DOCS = { name: "docs", uses: { folder: OTHER } };
/** Each row is the space acme as factories.ts lists it, the folders of the factories that it uses, and whether these are surely all. */
const USED: [what: string, space: Named & { repos?: (Named & { name: string })[] }, folders: string[], all: boolean][] = [
  ["with a factory and one for a repo uses both", { uses: { folder: FOLDER }, repos: [DOCS] }, [FOLDER, OTHER], true],
  ["whose factory can't be used still uses it", { uses: { folder: FOLDER }, problem: "It can't be used" }, [FOLDER], true],
  ["with a factory only for a repo surely uses no other", { problem: "It names no factory", repos: [DOCS] }, [OTHER], true],
  ["that names a factory for no repo of its own surely uses no other", { uses: { folder: FOLDER }, repos: [DOCS, { name: "dosc", problem: "It has no such repo" }] }, [FOLDER, OTHER], true],
  ["with a repo that git can't open may use another", { uses: { folder: FOLDER }, repos: [DOCS, { name: "web", problem: "hive can't open it", unsure: true }] }, [FOLDER, OTHER], false],
  ["whose hive.yaml can't be used may use any", { problem: "It isn't YAML", unsure: true }, [], false],
];
for (const [what, space, folders, all] of USED) {
  test(`a space ${what}`, () => assert.deepEqual(usedIn([{ name: "acme", ...space }], "acme"), { folders, all }));
}

test("a space that isn't listed or isn't known, and any before the spaces are read, may use any factory", () => {
  const spaces = [{ name: "acme", uses: { folder: FOLDER } }];
  for (const [listed, name] of [[spaces, "gone"], [spaces, null], [null, "acme"]] as const) assert.deepEqual(usedIn(listed && [...listed], name), { folders: [], all: false });
});

/** Each row is the names of the spaces, null for one that hive can't tell, whether the spaces have been read, the folders of the factories that they use, and whether these are surely all. */
const USED_IN_EACH: [what: string, names: (string | null)[], isRead: boolean, folders: string[], all: boolean][] = [
  ["two spaces use those of both, each once", ["acme", "beta"], true, [FOLDER, OTHER], true],
  ["a space beside one that isn't known may use another", ["acme", null], true, [FOLDER], false],
  ["a space beside one that isn't listed may use another", ["acme", "gone"], true, [FOLDER], false],
  ["no space surely uses none", [], true, [], true],
  ["no space may use any before the spaces are read", [], false, [], false],
  ["two spaces may use any before the spaces are read", ["acme", "beta"], false, [], false],
];
for (const [what, names, isRead, folders, all] of USED_IN_EACH) {
  test(`in ALL, ${what}`, () => {
    const spaces = [{ name: "acme", uses: { folder: FOLDER } }, { name: "beta", uses: { folder: FOLDER }, repos: [DOCS] }];
    assert.deepEqual(usedInEach(isRead ? spaces : null, names), { folders, all });
  });
}
