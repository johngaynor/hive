import assert from "node:assert/strict";
import { test } from "node:test";
import { chainsOf, groupsOf, ownIssues, repoNameOf } from "../../herdr/mods/hive/groups.js";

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

/** Each section of Block Chains, with its rows written as above, and after each the space it is of, when that is another one, and the blockers that it names. Only 2 has a card. `label` is the space's. */
function sections(found: object[], all: object[], label: string | null = null): [name: string, rows: string[]][] {
  return chainsOf(found, all, [{ id: "2" }], label).map(({ name, rows }: { name: string; rows: (Row & { space: string | null; blockers: { identifier: string }[] })[] }) => [
    name,
    rows.map((row) => [...written([row]), ...(row.space === null ? [] : [`[${row.space}]`]), ...row.blockers.map(({ identifier }) => `<${identifier}`)].join(" ")),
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
/** The same, with the labels `labels`. */
const labelled = (id: string, state: keyof typeof STATES, labels: string[], ...blockers: string[]) => ({ ...blocked(id, state, ...blockers), labels });
/** Issues of the space api, where another space's issue, 1, blocks 3. */
const SPACES = [labelled("4", "Todo", ["Space/api"]), labelled("3", "Backlog", ["Space/api"], "1"), labelled("1", "Todo", ["Space/web"])];
/** Each row is a whole list, the ids of those that a search finds, which are all the space api's own, and the sections that it then shows. */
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
  ["only an issue that another space's issue doesn't block leaves that one out", SPACES, ["4"], [["Unblocked", ["4"]]]],
  ["only an issue that another space's issue blocks keeps that one over it", SPACES, ["3"], [["Blocked", ["1 [web]", "  3 <1"]]]],
];
for (const [what, issues, finds, groups] of SEARCHED) {
  test(`in the Block Chains tab, a search that finds ${what}`, () => {
    assert.deepEqual(sections(issues.filter(({ id }) => finds.includes(id)), issues, "Space/api"), groups);
  });
}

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
  test(`an issue with ${what} is ${missing === null ? "not " : ""}marked as having no space, in every section of both tabs`, () => {
    // 2 is a parent, blocked by 3, which 4 blocks and is ready to start: so 2 is in the parents' section, 3 in Blocked and 4 in all the others. Its sub-issue 1 isn't looked at.
    const all = [labelled("4", "Backlog", labels), labelled("3", "Todo", labels, "4"), labelled("2", "Todo", labels, "3"), { ...subIssue("2", "1"), labels: ["Space/api"] }];
    const marks = (rows: { issue: { id: string }; noSpace: string | null }[]) => rows.filter(({ issue }) => issue.id !== "1").map(({ noSpace }) => noSpace);
    const groups = groupsOf(all, [], label);
    assert.deepEqual(groups.flatMap(({ rows }: { rows: [] }) => marks(rows)), [missing, missing, missing]);
    const chains = chainsOf(all, all, [], label);
    assert.deepEqual(chains.map(({ name }: { name: string }) => name), ["Ready to start", "Blocked", "Unblocked", PARENTS]);
    for (const { name, rows } of chains) assert.ok(marks(rows).length > 0 && marks(rows).every((mark) => mark === missing), name);
  });
}

const API = ["Space/api"];
const WEB = ["Space/web"];
/** Each row is the team's whole list, of which the space api lists its own, and the sections that it shows. */
const FOREIGN: [what: string, issues: object[], groups: [name: string, rows: string[]][]][] = [
  [
    "an issue in the backlog that another space's issue blocks stays blocked, isn't ready to start, and is under that one, which is marked with its space and is nowhere else",
    [labelled("3", "Backlog", API, "1"), labelled("1", "Todo", WEB)],
    [["Blocked", ["1 [web]", "  3 <1"]]],
  ],
  [
    "another space's issue in a chain of the space's own is under what blocks it, over what it blocks",
    [labelled("3", "Todo", API, "5"), labelled("5", "Todo", WEB, "1"), labelled("1", "Todo", API)],
    [["Blocked", ["1", "  5 [web] <1", "    3 <5"]], ["Unblocked", ["1"]]],
  ],
  [
    "another space's issue that is only a later blocker isn't there",
    [labelled("3", "Todo", API, "1", "5"), labelled("5", "Todo", WEB), labelled("1", "Todo", API)],
    [["Blocked", ["1", "  3 <1 <5"]], ["Unblocked", ["1"]]],
  ],
  [
    "another space's issue that blocks two of the space's is there once, over both",
    [labelled("4", "Todo", [], "1"), labelled("3", "Todo", API, "1"), labelled("1", "Todo", WEB)],
    [["Blocked", ["1 [web]", "  4 <1", "  3 <1"]]],
  ],
  [
    "another space's issue with sub-issues isn't there, and what it blocks is at the top level, naming it",
    [{ ...subIssue("5", "6"), labels: WEB }, labelled("3", "Todo", API, "5"), labelled("5", "Todo", WEB)],
    [["Blocked", ["3 <5"]]],
  ],
  [
    "another space's issue blocked only by another space's is at the top level, naming that one",
    [labelled("3", "Todo", API, "5"), labelled("5", "Todo", WEB, "6"), labelled("6", "Todo", WEB)],
    [["Blocked", ["5 [web] <6", "  3 <5"]]],
  ],
];
for (const [what, issues, groups] of FOREIGN) {
  test(`in the Block Chains tab, ${what}`, () => {
    assert.deepEqual(sections(ownIssues(issues, "Space/api"), issues, "Space/api"), groups);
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
