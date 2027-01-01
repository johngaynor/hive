import assert from "node:assert/strict";
import { test } from "node:test";
import { groupsOf, ownIssues, repoNameOf, spaceNameOf } from "../../herdr/mods/hive/groups.js";

const STATES = {
  Triage: { name: "Triage", type: "triage", position: 0 },
  Backlog: { name: "Backlog", type: "backlog", position: 1 },
  Todo: { name: "Todo", type: "unstarted", position: 2 },
  "In Progress": { name: "In Progress", type: "started", position: 3 },
  "In Review": { name: "In Review", type: "started", position: 4 },
};

/** An open issue, whose id is its identifier too. */
function issue(id: string, state: keyof typeof STATES, parent: string | null = null) {
  return { id, identifier: id, title: `Issue ${id}`, state: STATES[state], parent: parent === null ? null : { id: parent } };
}

type Row = { issue: { id: string }; depth: number; hasCard: boolean };

/** Rows as they show: an indent of two spaces for each level, and a star on one that has a card. */
function written(rows: Row[]): string[] {
  return rows.map(({ issue, depth, hasCard }) => `${"  ".repeat(depth)}${issue.id}${hasCard ? "*" : ""}`);
}

/** Each group's name, with its rows as they show. */
function shown(issues: object[], cards: object[] = []): [name: string, rows: string[]][] {
  return groupsOf(issues, cards).map(({ name, rows }: { name: string; rows: Row[] }) => [name, written(rows)]);
}

// Each list has the newest issue first, as openIssues gives it.
const LISTS: [what: string, issues: object[], groups: [name: string, rows: string[]][]][] = [
  [
    "statuses go by their type and then their position, and each keeps its newest issue first",
    [issue("9", "Triage"), issue("8", "Backlog"), issue("7", "In Review"), issue("6", "Todo"), issue("5", "In Progress"), issue("4", "Backlog"), issue("3", "In Review")],
    [["In Progress", ["5"]], ["In Review", ["7", "3"]], ["Todo", ["6"]], ["Backlog", ["8", "4"]], ["Triage", ["9"]]],
  ],
  [
    "sub-issues go under their parent, whatever their own status, and leave no empty group",
    [issue("9", "Todo"), issue("8", "In Progress", "2"), issue("7", "Triage", "2"), issue("2", "Todo")],
    [["Todo", ["9", "2", "  8", "  7"]]],
  ],
  [
    "a sub-issue whose parent isn't in the list is in the group of its own status",
    [issue("8", "In Progress", "gone"), issue("2", "Todo")],
    [["In Progress", ["8"]], ["Todo", ["2"]]],
  ],
  [
    "a sub-issue of a sub-issue is one level further in, under its own parent",
    [issue("9", "Todo", "1"), issue("8", "Backlog", "2"), issue("2", "Todo", "1"), issue("1", "In Progress")],
    [["In Progress", ["1", "  9", "  2", "    8"]]],
  ],
  ["no issues have no groups", [], []],
];
for (const [what, issues, groups] of LISTS) {
  test(`in the Issues tab, ${what}`, () => {
    assert.deepEqual(shown(issues), groups);
  });
}

/** An open issue with the labels `labels`. */
const labelled = (id: string, state: keyof typeof STATES, labels: string[]) => ({ ...issue(id, state), labels });

/** Each row is the labels of an issue, the space's label, and whether the issue is the space's own. */
const OWN: [what: string, labels: string[], label: string | null, own: boolean][] = [
  ["the space's label", ["Space/api"], "Space/api", true],
  ["no labels", [], "Space/api", true],
  ["another space's label", ["Space/web"], "Space/api", false],
  ["both the space's label and another's", ["Space/web", "Space/api"], "Space/api", true],
  ["only a label of another group", ["Area/ui", "Bug"], "Space/api", true],
  ["another space's label, when the space's label isn't known", ["Space/web"], null, true],
];
for (const [what, labels, label, own] of OWN) {
  test(`an issue with ${what} is ${own ? "" : "not "}the space's own`, () => {
    const all = [labelled("2", "Todo", labels), labelled("1", "Todo", [])];
    assert.deepEqual(ownIssues(all, label).map(({ id }: { id: string }) => id), own ? ["2", "1"] : ["1"]);
  });
}

/** Each row is the labels of an issue, the space's label, and the label it is marked as missing, or null when it isn't marked. */
const NO_SPACE: [what: string, labels: string[], label: string | null, missing: string | null][] = [
  ["no labels", [], "Space/api", "Space/api"],
  ["only labels of other groups", ["Area/ui", "Bug"], "Space/api", "Space/api"],
  ["the space's label", ["Space/api"], "Space/api", null],
  ["both the space's label and another's", ["Space/web", "Space/api"], "Space/api", null],
  ["no labels, when the space's label isn't known", [], null, null],
];
for (const [what, labels, label, missing] of NO_SPACE) {
  test(`an issue with ${what} is ${missing === null ? "not " : ""}marked as having no space, in every group and as a parent`, () => {
    // 4 is in the backlog, and 3 and 2 are to do. 2 is a parent, whose sub-issue 1 isn't looked at.
    const all = [labelled("4", "Backlog", labels), labelled("3", "Todo", labels), labelled("2", "Todo", labels), { ...issue("1", "Todo", "2"), labels: ["Space/api"] }];
    const rows = groupsOf(all, [], label).flatMap(({ rows }: { rows: (Row & { noSpace: string | null })[] }) => rows);
    assert.deepEqual(rows.filter(({ issue }) => issue.id !== "1").map(({ noSpace }) => noSpace), [missing, missing, missing]);
  });
}

/** Each row is an issue's labels, and the name of its space, or null for none. */
const SPACE_NAMES: [what: string, labels: string[] | undefined, name: string | null][] = [
  ["a space", ["Repo/web", "Space/shop"], "shop"],
  ["two spaces", ["Space/web", "Space/api"], "web"],
  ["no space", ["Area/ui", "Repo/web"], null],
  ["nothing, with no labels read", undefined, null],
];
for (const [what, labels, name] of SPACE_NAMES) {
  test(`the space of an issue whose labels name ${what} is ${name}`, () => {
    assert.equal(spaceNameOf({ labels }), name);
  });
}

/** The repos of a space, of which api is linked twice. */
const REPOS = [{ name: "api", links: ["api", "api-too"] }, { name: "web", links: ["web"] }];
/** Each row is an issue's labels, and the name of the repo it is for, or null for none. */
const NAMED: [what: string, labels: string[] | undefined, name: string | null][] = [
  ["a repo's first link", ["Space/shop", "Repo/web"], "web"],
  ["a repo's second link", ["Repo/api-too"], "api"],
  ["no repo of the space", ["Repo/docs"], "docs"],
  ["no repo of the space, and then one of its repos", ["Repo/docs", "Repo/web"], "web"],
  ["nothing, with no Repo label", ["Space/api", "web"], null],
  ["nothing, with no labels read", undefined, null],
];
for (const [what, labels, name] of NAMED) {
  test(`the repo of an issue whose labels name ${what} is ${name}`, () => {
    assert.equal(repoNameOf({ labels }, REPOS), name);
  });
}

test("an issue is marked when one of the repo's cards has its identifier, as a sub-issue too", () => {
  const cards = [{ id: "LAB-131" }, { id: "LAB-13" }, { id: "#12" }, { id: null }];
  // Linear's own id is another thing than the identifier that a card has.
  const issues = [{ ...issue("LAB-131", "Todo", "i1"), id: "i2" }, { ...issue("LAB-130", "Todo"), id: "i1" }, { ...issue("LAB-13", "Todo"), id: "i0" }];
  assert.deepEqual(shown(issues, cards), [["Todo", ["i1", "  i2*", "i0*"]]]);
});
