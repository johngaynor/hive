import assert from "node:assert/strict";
import { test } from "node:test";
import { chainsOf, groupsOf, ownIssues } from "../herdr/mods/hive/groups.js";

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

/** The same, with the ids of the issues that block it, in Linear's order. */
function blocked(id: string, state: keyof typeof STATES, ...blockers: string[]) {
  return { ...issue(id, state), blockers: blockers.map((id) => ({ id })) };
}

/** A sub-issue of `parent` that nothing blocks. */
function subIssue(parent: string, id: string, state: keyof typeof STATES = "Todo") {
  return { ...issue(id, state, parent), blockers: [] };
}

/** The section of the issues that have sub-issues. */
const PARENTS = "Has sub-issues, never built";

/** Each section of Block Chains, with its rows written as above, and after each the blockers that it names. Only 2 has a card. */
function sections(found: object[], all: object[]): [name: string, rows: string[]][] {
  return chainsOf(found, all, [{ id: "2" }]).map(({ name, rows }: { name: string; rows: (Row & { blockers: { identifier: string }[] })[] }) => [
    name,
    rows.map((row) => [...written([row]), ...row.blockers.map(({ identifier }) => `<${identifier}`)].join(" ")),
  ]);
}

/** Each row is a list, the newest issue first, and the sections that it shows. */
const CHAINS: [what: string, issues: object[], groups: [name: string, rows: string[]][]][] = [
  [
    "a blocked issue is one level further in than the one that blocks it, to any depth, from an unblocked one that is in both sections, and keeps its card's mark",
    [blocked("4", "Todo", "3"), blocked("3", "Todo", "2"), blocked("2", "Todo", "1"), blocked("1", "Todo")],
    [["Blocked", ["1", "  2* <1", "    3 <2", "      4 <3"]], ["Unblocked", ["1"]]],
  ],
  [
    "one with several blockers is there once, under the first of them in Linear's order",
    [blocked("9", "Todo", "2", "5"), blocked("5", "Todo", "1"), blocked("2", "Todo", "1"), blocked("1", "Todo")],
    [["Blocked", ["1", "  5 <1", "  2* <1", "    9 <2 <5"]], ["Unblocked", ["1"]]],
  ],
  [
    "one whose first blocker is unblocked is under that one, also when the next is blocked",
    [blocked("9", "Todo", "1", "2"), blocked("2", "Todo", "1"), blocked("1", "Todo")],
    [["Blocked", ["1", "  9 <1 <2", "  2* <1"]], ["Unblocked", ["1"]]],
  ],
  [
    "an unblocked issue that is only a later blocker isn't in Blocked",
    [blocked("9", "Todo", "2", "5"), blocked("5", "Todo"), blocked("2", "Todo")],
    [["Blocked", ["2*", "  9 <2 <5"]], ["Unblocked", ["5", "2*"]]],
  ],
  ["there is no Blocked section when nothing is blocked", [blocked("3", "Todo"), blocked("1", "Todo")], [["Unblocked", ["3", "1"]]]],
  ["one whose blockers aren't in the list is unblocked", [blocked("3", "Todo", "gone", "lost"), blocked("1", "Todo")], [["Unblocked", ["3", "1"]]]],
  [
    "one whose first blocker isn't in the list names only the next that is",
    [blocked("3", "Todo", "gone", "1"), blocked("1", "Todo")],
    [["Blocked", ["1", "  3 <1"]], ["Unblocked", ["1"]]],
  ],
  [
    "issues that block each other in a loop are all blocked, under the first listed of them, with what they block",
    [blocked("9", "Todo", "5"), blocked("7", "Todo", "5"), blocked("6", "Todo", "7"), blocked("5", "Todo", "6")],
    [["Blocked", ["7 <5", "  6 <7", "    5 <6", "      9 <5"]]],
  ],
  [
    "the newest is first in both sections and under a blocker, whatever the statuses",
    [blocked("9", "Triage"), blocked("8", "Backlog", "2"), blocked("7", "In Progress"), blocked("6", "In Review", "2"), blocked("5", "Todo", "1"), blocked("4", "Backlog", "3"), blocked("3", "Todo"), blocked("2", "Todo", "1"), blocked("1", "Todo")],
    [["Blocked", ["3", "  4 <3", "1", "  5 <1", "  2* <1", "    8 <2", "    6 <2"]], ["Unblocked", ["9", "7", "3", "1"]]],
  ],
  ["a sub-issue isn't put under its parent", [subIssue("1", "3"), blocked("1", "Todo")], [["Unblocked", ["3"]], [PARENTS, ["1"]]]],
  [
    "issues with sub-issues are in a section of their own, blocked or not, and not under one another",
    [subIssue("4", "9"), subIssue("3", "8"), blocked("4", "Todo", "3"), blocked("3", "Todo"), blocked("1", "Todo")],
    [["Unblocked", ["9", "8", "1"]], [PARENTS, ["4 <3", "3"]]],
  ],
  [
    "a parent whose own parent is listed is in the parents' section beside it",
    [subIssue("2", "3"), subIssue("1", "2"), blocked("1", "Todo")],
    [["Unblocked", ["3"]], [PARENTS, ["2*", "1"]]],
  ],
  [
    "one that a blocked parent blocks is at the top level of Blocked, and names the parent",
    [subIssue("5", "9"), blocked("7", "Todo", "5"), blocked("5", "Todo", "1"), blocked("1", "Todo")],
    [["Blocked", ["7 <5"]], ["Unblocked", ["9", "1"]], [PARENTS, ["5 <1"]]],
  ],
  [
    "a loop that goes through a parent is cut there, and the others of it stay under each other",
    [subIssue("5", "9"), blocked("7", "Todo", "6"), blocked("6", "Todo", "5"), blocked("5", "Todo", "7")],
    [["Blocked", ["6 <5", "  7 <6"]], ["Unblocked", ["9"]], [PARENTS, ["5 <7"]]],
  ],
  [
    "only the unblocked backlog issues with no card and no sub-issues are ready to start, over the other sections, which have them too",
    [blocked("9", "Triage"), blocked("8", "Todo"), blocked("7", "In Progress"), subIssue("5", "6", "Backlog"), blocked("5", "Backlog"), blocked("4", "Backlog", "3"), blocked("3", "Backlog"), blocked("2", "Backlog"), blocked("1", "Backlog", "gone")],
    [["Ready to start", ["6", "3", "1"]], ["Blocked", ["3", "  4 <3"]], ["Unblocked", ["9", "8", "7", "6", "3", "2*", "1"]], [PARENTS, ["5"]]],
  ],
  ["no issues have no sections", [], []],
];
for (const [what, issues, groups] of CHAINS) {
  test(`in the Block Chains tab, ${what}`, () => {
    assert.deepEqual(sections(issues, issues), groups);
  });
}

const CHAIN = [blocked("3", "Todo", "2"), blocked("2", "Todo", "1"), blocked("1", "Todo")];
const LOOP = [blocked("7", "Todo", "5"), blocked("6", "Todo", "7"), blocked("5", "Todo", "6")];
const FAMILY = [subIssue("2", "4"), blocked("3", "Todo", "2"), blocked("2", "Todo")];
const BACKLOG = [subIssue("5", "6", "Backlog"), blocked("5", "Backlog"), blocked("4", "Backlog", "3"), blocked("3", "Backlog"), blocked("1", "Backlog")];
/** Each row is a whole list, the ids of those that a search finds, and the sections that it then shows. */
const SEARCHED: [what: string, issues: { id: string }[], finds: string[], groups: [name: string, rows: string[]][]][] = [
  ["only a blocked issue stays blocked, at the top level, and names its blocker", CHAIN, ["3"], [["Blocked", ["3 <2"]]]],
  ["all of a chain but the unblocked one at its top has the next at the top level, and names that one", CHAIN, ["3", "2"], [["Blocked", ["2* <1", "  3 <2"]]]],
  ["only the blocker at the top of a chain shows it as unblocked", CHAIN, ["1"], [["Unblocked", ["1"]]]],
  ["only one of a loop shows it as blocked", LOOP, ["5"], [["Blocked", ["5 <6"]]]],
  ["only a parent, and none of its sub-issues, keeps it in the parents' section", FAMILY, ["2"], [[PARENTS, ["2*"]]]],
  ["only an issue that a parent blocks shows it as blocked, and names the parent", FAMILY, ["3"], [["Blocked", ["3 <2"]]]],
  [
    "one issue that is ready to start, a blocked one and a parent shows only the first as ready",
    BACKLOG,
    ["5", "4", "1"],
    [["Ready to start", ["1"]], ["Blocked", ["4 <3"]], ["Unblocked", ["1"]], [PARENTS, ["5"]]],
  ],
];
for (const [what, issues, finds, groups] of SEARCHED) {
  test(`in the Block Chains tab, a search that finds ${what}`, () => {
    assert.deepEqual(sections(issues.filter(({ id }) => finds.includes(id)), issues), groups);
  });
}

/** The same, with the labels `labels`. */
const labelled = (id: string, state: keyof typeof STATES, labels: string[], ...blockers: string[]) => ({ ...blocked(id, state, ...blockers), labels });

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

test("in the Block Chains tab, an issue in the backlog that another space's issue blocks stays blocked, names it, and isn't ready to start", () => {
  const all = [labelled("3", "Backlog", ["Space/api"], "1"), labelled("1", "Todo", ["Space/web"])];
  assert.deepEqual(sections(ownIssues(all, "Space/api"), all), [["Blocked", ["3 <1"]]]);
});

test("an issue is marked when one of the repo's cards has its identifier, as a sub-issue too", () => {
  const cards = [{ id: "LAB-131" }, { id: "LAB-13" }, { id: "#12" }, { id: null }];
  // Linear's own id is another thing than the identifier that a card has.
  const issues = [{ ...issue("LAB-131", "Todo", "i1"), id: "i2" }, { ...issue("LAB-130", "Todo"), id: "i1" }, { ...issue("LAB-13", "Todo"), id: "i0" }];
  assert.deepEqual(shown(issues, cards), [["Todo", ["i1", "  i2*", "i0*"]]]);
});
