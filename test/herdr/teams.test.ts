import assert from "node:assert/strict";
import { test } from "node:test";
import { issuesNote, keyOf, noMatch, teamOf, withTeam } from "../../herdr/mods/hive/teams.js";

const TYPED: [typed: string, found: object][] = [
  ["LAB", { key: "LAB" }],
  [" lab \n", { key: "LAB" }],
  ["", { key: null }],
  ["  ", { key: null }],
  ["LA B", { problem: "LA B can't be a team's key, which is letters and digits, such as LAB." }],
  ["1AB", { problem: "1AB can't be a team's key, which is letters and digits, such as LAB." }],
];
for (const [typed, found] of TYPED) {
  test(`what is typed as ${JSON.stringify(typed)} is taken for a team's key as ${JSON.stringify(found)}`, () => {
    assert.deepEqual(keyOf(typed), found);
  });
}

test("each space keeps a team of its own, and clearing one leaves the others", () => {
  let teams = withTeam(undefined, "s1", "LAB");
  teams = withTeam(teams, "s2", "OPS");
  assert.deepEqual([teamOf(teams, "s1"), teamOf(teams, "s2"), teamOf(teams, "s3"), teamOf(teams, undefined)], ["LAB", "OPS", null, null]);
  teams = withTeam(teams, "s1", null);
  assert.deepEqual([teamOf(teams, "s1"), teamOf(teams, "s2")], [null, "OPS"]);
  assert.deepEqual(withTeam(teams, "s2", "WEB"), { s2: "WEB" });
  assert.equal(teamOf(undefined, "s1"), null, "nothing is kept yet");
});

const NOTES: [what: string, at: { team: string | null; count: number | null; problem: string | null }, note: RegExp | null][] = [
  ["no team", { team: null, count: null, problem: null }, /^This space has no Linear team\. Set one in the settings.*key, such as LAB\.$/],
  ["no team, whatever was read before", { team: null, count: 3, problem: "x" }, /^This space has no Linear team/],
  ["nothing read yet", { team: "LAB", count: null, problem: null }, /^Reading the open issues of LAB\.$/],
  ["a problem", { team: "LAB", count: null, problem: "Linear refused the key" }, /^Couldn't read the issues of LAB: Linear refused the key$/],
  ["no issues", { team: "LAB", count: 0, problem: null }, /^LAB has no open issues\.$/],
  ["a list", { team: "LAB", count: 2, problem: null }, null],
];
for (const [what, at, note] of NOTES) {
  test(`the Issues tab says of ${what}: ${note}`, () => {
    if (note === null) assert.equal(issuesNote(at), null);
    else assert.match(issuesNote(at)!, note);
  });
}

const SEARCHED: [what: string, at: { count: number | null; found: number }, note: string | null][] = [
  ["some of the issues", { count: 3, found: 1 }, null],
  ["none of the issues", { count: 3, found: 0 }, "No issue matches the search."],
  ["nothing, as there are no issues", { count: 0, found: 0 }, null],
  ["nothing, as no issues are read yet", { count: null, found: 0 }, null],
];
for (const [what, at, note] of SEARCHED) {
  test(`with a search that finds ${what}, the Issues tab says: ${note}`, () => {
    assert.equal(noMatch(at), note);
  });
}
