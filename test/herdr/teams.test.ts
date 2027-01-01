import assert from "node:assert/strict";
import { test } from "node:test";
import { issuesNote, keyOf, noMatch, teamOf, teamsOf, withTeam } from "../../herdr/mods/hive/teams.js";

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

/** Each row is the teams of the space's repos, or null outside the folder of a space with several repos, the team set in the settings, and the teams whose issues are listed. */
const READS: [across: string[] | null, kept: string | null, teams: string[]][] = [
  [["LAB", "WEB"], "OPS", ["LAB", "WEB"]],
  [[], "OPS", ["OPS"]],
  [[], null, []],
  [null, "OPS", ["OPS"]],
  [null, null, []],
];
for (const [across, kept, teams] of READS) {
  test(`with the repos' teams ${JSON.stringify(across)} and ${kept} in the settings, the issues of ${JSON.stringify(teams)} are listed`, () => {
    assert.deepEqual(teamsOf(across === null ? null : { teams: across }, kept), teams);
  });
}

const NOTES: [what: string, at: { teams: string[]; count: number | null; problem: string | null; unread?: { name: string; why: string }[]; looking?: boolean; every?: boolean; unseen?: string; missing?: { name: string; why: string }[] }, note: RegExp | null][] = [
  ["a space that isn't read yet", { teams: [], count: null, problem: null, looking: true }, /^Looking for the space's Linear team\.$/],
  ["a space that isn't read yet, with a list from before", { teams: ["LAB"], count: 2, problem: null, looking: true }, null],
  ["two repos whose teams can't be told", { teams: [], count: 2, problem: "x", unread: [{ name: "api", why: "a" }, { name: "web", why: "b" }] }, /^Couldn't tell which Linear team api names, so no issues are read: a\nCouldn't tell which Linear team web names, so no issues are read: b$/],
  ["no team", { teams: [], count: null, problem: null }, /^This space has no Linear team\. Set one in the settings: type the team's key, such as LAB\.$/],
  ["no team, whatever was read before", { teams: [], count: 3, problem: "x" }, /^This space has no Linear team/],
  ["nothing read yet", { teams: ["LAB"], count: null, problem: null }, /^Reading the open issues of LAB\.$/],
  ["a problem", { teams: ["LAB"], count: null, problem: "Linear refused the key" }, /^Couldn't read the issues of LAB: Linear refused the key$/],
  ["no issues", { teams: ["LAB"], count: 0, problem: null }, /^LAB has no open issues\.$/],
  ["no issues of two teams", { teams: ["LAB", "WEB"], count: 0, problem: null }, /^LAB and WEB have no open issues\.$/],
  ["nothing read yet of three", { teams: ["LAB", "OPS", "WEB"], count: null, problem: null }, /^Reading the open issues of LAB, OPS and WEB\.$/],
  ["a list", { teams: ["LAB"], count: 2, problem: null }, null],
  ["all the spaces, which aren't read yet", { every: true, teams: [], count: null, problem: null, looking: true }, /^Looking for the Linear teams of all the spaces\.$/],
  ["all the spaces, which can't be read", { every: true, teams: [], count: null, problem: null, unseen: "it broke" }, /^Couldn't read the spaces, so no issues are read: it broke$/],
  ["all the spaces, with no team", { every: true, teams: [], count: null, problem: null }, /^None of the spaces on this computer has a Linear team\. Go to a space and set one in the settings: type the team's key, such as LAB\.$/],
  ["all the spaces, with no team and one that can't be read", { every: true, teams: [], count: null, problem: null, missing: [{ name: "acme", why: "it is broken" }] }, /^Couldn't read acme, so the Linear teams that its repos name aren't known: it is broken\nNone of the spaces that could be read has a Linear team\. Go to a space and set one in the settings: type the team's key, such as LAB\.$/],
  ["a repo with a control character in its name", { teams: ["LAB"], count: 2, problem: null, unread: [{ name: "do\u001bcs", why: "a" }] }, /^Couldn't tell which Linear team do␛cs names, so no issues are read: a$/],
  ["all the spaces, with a repo whose team can't be told", { every: true, teams: ["LAB"], count: 2, problem: null, unread: [{ name: "docs in acme", why: "a" }] }, /^Couldn't tell which Linear team docs in acme names, so no issues are read: a$/],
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
