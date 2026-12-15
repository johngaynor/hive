import assert from "node:assert/strict";
import { test } from "node:test";
import { chainsOf, groupsOf } from "../herdr/mods/hive/groups.js";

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

/** Each row is a list, the newest issue first, and the rows that it shows, written as above. Only 2 has a card. */
const CHAINS: [what: string, issues: object[], rows: string[]][] = [
  [
    "an issue is one level further in than the one that blocks it, to any depth, and keeps its card's mark",
    [blocked("4", "Todo", "3"), blocked("3", "Todo", "2"), blocked("2", "Todo", "1"), blocked("1", "Todo")],
    ["1", "  2*", "    3", "      4"],
  ],
  [
    "one with several blockers is there once, under the first of them in Linear's order",
    [blocked("9", "Todo", "1", "5"), blocked("5", "Todo"), blocked("1", "Todo")],
    ["5", "1", "  9"],
  ],
  ["those that nothing blocks and that block nothing are all at the top level", [blocked("3", "Todo"), blocked("1", "Todo")], ["3", "1"]],
  ["one whose blockers aren't in the list is at the top level", [blocked("3", "Todo", "gone", "lost"), blocked("1", "Todo")], ["3", "1"]],
  ["one whose first blocker isn't in the list is under the next that is", [blocked("3", "Todo", "gone", "1"), blocked("1", "Todo")], ["1", "  3"]],
  [
    "issues that block each other in a loop are under the first listed of them, with what they block",
    [blocked("9", "Todo", "5"), blocked("7", "Todo", "5"), blocked("6", "Todo", "7"), blocked("5", "Todo", "6")],
    ["7", "  6", "    5", "      9"],
  ],
  [
    "the newest is first at the top level and under a blocker, whatever the statuses",
    [blocked("9", "Triage"), blocked("8", "Backlog", "2"), blocked("7", "In Progress"), blocked("6", "In Review", "2"), blocked("2", "Todo")],
    ["9", "7", "2*", "  8", "  6"],
  ],
  ["a sub-issue isn't put under its parent", [{ ...issue("3", "Todo", "1"), blockers: [] }, blocked("1", "Todo")], ["3", "1"]],
];
for (const [what, issues, rows] of CHAINS) {
  test(`in the Block Chains tab, ${what}`, () => {
    assert.deepEqual(written(chainsOf(issues, [{ id: "2" }])), rows);
  });
}

test("an issue is marked when one of the repo's cards has its identifier, as a sub-issue too", () => {
  const cards = [{ id: "LAB-131" }, { id: "LAB-13" }, { id: "#12" }, { id: null }];
  // Linear's own id is another thing than the identifier that a card has.
  const issues = [{ ...issue("LAB-131", "Todo", "i1"), id: "i2" }, { ...issue("LAB-130", "Todo"), id: "i1" }, { ...issue("LAB-13", "Todo"), id: "i0" }];
  assert.deepEqual(shown(issues, cards), [["Todo", ["i1", "  i2*", "i0*"]]]);
});
