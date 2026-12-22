// Starts hive: space rename, factories
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { expanded } from "../../src/factory/expand.ts";
import { git } from "../../src/git/git.ts";
import { saveRun } from "../../src/card/run-file.ts";
import { lockWatch } from "../../src/watch/file.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { clonedRepo, inSpace, linearInTurn, newRun, setEnv } from "../fake-claude.ts";
import { hive } from "../fake-cli.ts";
import { sharedDefault, strict } from "../factory/imports-shared.ts";
import "../leftovers.ts";
import { SPACES, spaces } from "./space-shared.ts";

/** A repo in a space of a name that no other test uses, with `factories` of its own, and a new name for the space that no other test uses either. Both are taken away after the test. */
function toRename(t: TestContext, factories: string[] = []) {
  const repo = clonedRepo(t, { space: false });
  const id = path.basename(path.dirname(repo.checkout));
  const [old, now] = [`old-${id}`, `new-${id}`];
  const space = inSpace(t, repo.checkout, { name: old, factories });
  t.after(() => rmSync(path.join(SPACES, now), { recursive: true, force: true }));
  return { ...repo, space, old, now, from: path.join(SPACES, old), to: path.join(SPACES, now) };
}

/** Renames the space, and checks that it did, with what it printed. */
function renames(checkout: string, old: string, now: string): string {
  const { status, stdout, stderr } = hive(checkout, "space", "rename", old, now);
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.ok(stdout.startsWith(`Renamed the space ${old} to ${now}: ${path.join(SPACES, old)} → ${path.join(SPACES, now)}\n`), stdout);
  assert.equal(existsSync(path.join(SPACES, old)), false);
  assert.ok(existsSync(path.join(SPACES, now, "hive.yaml")));
  return stdout;
}

/** What hive says of a link to a repo that is there, but that git can't open. */
const GIT_CANT = "/repos/locked can't be read, so hive can't tell which repo it leads to: git can't open ";

/** Each row is what is wrong, the space and new name that hive space rename is given, from those of a space that can be renamed, with a folder that is locked meanwhile, if any, and the mode that it then has, which is 000 when none is given, and what hive says of it. */
const RENAME_REFUSED: [what: string, ask: (t: TestContext, old: string, now: string) => [space: string, to: string, locked?: string, mode?: number], says: string][] = [
  ["the space isn't there", (_, old, now) => [`${old}-nosuch`, now], "-nosuch in "],
  ["the space's name starts with a dot", (_, __, now) => [".acme", now], `there is no space .acme in ${SPACES}`],
  ["the space's name is empty", (_, __, now) => ["", now], "there is no space with no name"],
  ["the new name is taken", (t, old) => [old, path.basename(inSpace(t, clonedRepo(t, { space: false }).checkout, { name: "taken" }))], `${SPACES}/taken is there already`],
  ["the new name is empty", (_, old) => [old, ""], "a space needs a name"],
  ["the new name starts with a dot", (_, old) => [old, ".shop"], "whose names start with a dot"],
  ["the new name is ..", (_, old) => [old, ".."], "whose names start with a dot"],
  ["the new name has a /", (_, old) => [old, "a/b"], "the name of one folder"],
  ["the space's repos can't be read", (_, old, now) => [old, now, path.join(SPACES, old, "repos")], "/repos can't be read, so hive can't tell which repos the space has: EACCES"],
  ["a repo of the space is in a folder that can't be searched", (t, old, now) => [old, now, path.dirname(lockedRepo(t, old))], "/repos/locked can't be read, so hive can't tell which repo it leads to: EACCES"],
  ["a repo of the space can't be read", (t, old, now) => [old, now, lockedRepo(t, old)], "/repos/locked can't be read, so hive can't tell which repo it leads to: EACCES"],
  ["the .git of a repo of the space can't be read", (t, old, now) => [old, now, path.join(lockedRepo(t, old), ".git")], GIT_CANT],
  ["the .git of a repo of the space can be listed but not opened", (t, old, now) => [old, now, path.join(lockedRepo(t, old), ".git"), 0o600], GIT_CANT],
  ["a link leads to a worktree of a repo whose .git can't be opened", (t, old, now) => [old, now, path.join(lockedRepo(t, old, (repo) => makeWorktree(repo, "A card").folder), ".git"), 0o600], GIT_CANT],
  ["a link leads to a folder inside a repo whose .git can't be opened", (t, old, now) => [old, now, path.join(lockedRepo(t, old, folderIn), ".git"), 0o600], GIT_CANT],
  [
    "the .git of a repo inside another repo can't be opened",
    (t, old, now) => {
      const inner = path.join(clonedRepo(t, { space: false }).checkout, "inner");
      lockedRepo(t, old, (repo) => (renameSync(repo, inner), inner));
      return [old, now, path.join(inner, ".git"), 0o600];
    },
    GIT_CANT,
  ],
  ["git can't read the config of a git folder that isn't called .git", (t, old, now) => (writeFileSync(path.join(gitFolderOf(lockedRepo(t, old)), "config"), "[\n"), [old, now]), GIT_CANT],
  ["a link leads to a worktree whose repo is gone", (t, old, now) => (rmSync(lockedRepo(t, old, (repo) => makeWorktree(repo, "A card").folder), { recursive: true }), [old, now]), GIT_CANT],
  [
    "git refuses a repo of the space, as one that another user owns",
    (t, old, now) => {
      setEnv(t, "GIT_CONFIG_NOSYSTEM", "1"); // The machine's own settings may have git take every repo, with safe.directory.
      setEnv(t, "GIT_CONFIG_GLOBAL", "/dev/null");
      setEnv(t, "GIT_TEST_ASSUME_DIFFERENT_OWNER", "1"); // Git's own tests set it, to have git take each repo for another user's.
      return [old, now];
    },
    "detected dubious ownership",
  ],
];

/** Links a second repo into the space `name`, as locked, for a test to take the permissions of, and gives its main folder. The link leads to what `linked` gives for that folder, or else to the folder itself. */
function lockedRepo(t: TestContext, name: string, linked = (repo: string) => repo): string {
  const { checkout } = clonedRepo(t, { space: false });
  symlinkSync(linked(checkout), path.join(SPACES, name, "repos/locked"));
  return checkout;
}

/** Makes a folder in `repo`, and gives it. */
function folderIn(repo: string): string {
  const folder = path.join(repo, "docs");
  mkdirSync(folder);
  return folder;
}

/** Puts the git folder of `repo` in the repo's place, and its files in files beside it, as some tools for dotfiles do, and gives `repo`. */
function gitFolderOf(repo: string): string {
  const files = path.join(path.dirname(repo), "files");
  renameSync(repo, files);
  renameSync(path.join(files, ".git"), repo);
  return repo;
}

for (const [what, ask, says] of RENAME_REFUSED) {
  test(`when ${what}, hive space rename says why, with exit 1, and changes nothing, also with --json`, (t) => {
    const { checkout, old, now } = toRename(t);
    const [space, to, locked, mode = 0o000] = ask(t, old, now);
    const before = spaces();
    if (locked !== undefined) chmodSync(locked, mode);
    try {
      for (const more of [[], ["--dry-run"]]) {
        const plain = hive(checkout, "space", "rename", space, to, ...more);
        assert.equal(plain.status, 1, plain.stderr);
        assert.equal(plain.stdout, "");
        assert.ok(plain.stderr.includes(says), `${says} is in ${plain.stderr}`);
        assert.ok(plain.stderr.startsWith(`The space ${space === "" ? "with no name" : space} can't be renamed`), plain.stderr);
      }
      const json = hive(checkout, "space", "rename", space, to, "--json");
      assert.equal(json.status, 1, json.stderr);
      assert.equal(json.stderr, "");
      const { refused } = JSON.parse(json.stdout) as { refused: string };
      assert.ok(refused.includes(says), `${says} is in ${refused}`);
      assert.deepEqual(spaces(), before);
    } finally {
      // So that it can be cleared away, also from a space that was renamed after all.
      for (const one of locked === undefined ? [] : [locked, locked.replace(path.join(SPACES, old), path.join(SPACES, now))]) if (existsSync(one)) chmodSync(one, 0o755);
    }
  });
}

/** Each row is whose factory a card under way in the space's repo runs through, whether that stops the rename, whether the space's own is a link, and whether the card runs through the folder that it was expanded into. */
const UNDER_WAY: [whose: string, stops: boolean, linked: boolean, imports?: true][] = [
  ["the space's own", true, false],
  ["the space's own, a link to a folder outside the space,", true, true],
  ["hive's", false, false],
  ["the space's own, which was expanded from what it imports,", false, false, true],
];

for (const [whose, stops, linked, imports] of UNDER_WAY) {
  test(`a card under way through ${whose} factory ${stops ? "stops hive space rename until it is done" : "doesn't stop hive space rename"}, and hive factories lists the space by its new name`, (t) => {
    const { checkout, space, old, now } = toRename(t, ["small"]);
    if (linked) {
      const outside = path.join(path.dirname(checkout), "small"); // Taken away with the repo.
      renameSync(path.join(space, "factories/small"), outside);
      symlinkSync(outside, path.join(space, "factories/small"));
    }
    const { folder } = makeWorktree(checkout, "A card");
    const run = newRun("A card", folder);
    saveRun(stops ? { ...run, factory: path.join(space, "factories/small") } : run);
    if (imports) {
      const from = strict(path.join(space, "factories/small"), sharedDefault(t, () => {}, { ownHome: false }).sha);
      saveRun({ ...run, factory: expanded(from), from });
    }
    if (stops) {
      const before = spaces();
      for (const more of [[], ["--dry-run"]]) {
        const { status, stdout, stderr } = hive(checkout, "space", "rename", old, now, ...more);
        assert.equal(status, 1, stderr);
        assert.equal(stdout, "");
        assert.ok(stderr.includes(`under way through the space's own factories, and would lose them:\n  ${folder}\nFinish or stop those cards first.`), stderr);
      }
      assert.deepEqual(spaces(), before);
      git(checkout, "worktree", "remove", "--force", folder); // The card is done.
    }
    renames(checkout, old, now);
    const listed = JSON.parse(hive(checkout, "factories", "--json").stdout) as { spaces: { name: string }[] };
    const names = listed.spaces.map(({ name }) => name);
    assert.ok(names.includes(now) && !names.includes(old), names.join(", "));
  });
}

/** An open issue of the team LAB, as Linear gives it, with the labels of the group Space that it has. */
function openIssue(number: number, spaces: string[]): object {
  return {
    id: `id-${number}`,
    identifier: `LAB-${number}`,
    title: `Issue ${number}`,
    url: `https://linear.app/acme/issue/LAB-${number}`,
    createdAt: `2026-01-0${number}T00:00:00.000Z`,
    state: { name: "Todo", type: "unstarted", position: 1 },
    parent: null,
    labels: { nodes: spaces.map((name) => ({ name, parent: { name: "Space" } })) },
    children: { nodes: [] },
    inverseRelations: { nodes: [] },
  };
}

/** Each row is what the repo's hive.yaml says, how Linear is set up for the space `<old>`, and what hive space rename says of the issues that still have its label, with `<old>`, `<now>` and `<repo>` for those, or null when it says nothing, and asks Linear nothing. */
const LABEL_LEFT: [what: string, yaml: string, linear: (t: TestContext, old: string) => void, says: string | null][] = [
  [
    "Linear has two open issues with the old label",
    "issues: LAB\n",
    (t, old) => void linearInTurn(t, [{ issues: { nodes: [openIssue(1, [old]), openIssue(2, ["other"]), openIssue(3, [old])], pageInfo: { hasNextPage: false } } }]),
    "2 open issues of the Linear team LAB still have the label Space/<old>, so the watch of <repo> won't start them from Todo until they have Space/<now>.",
  ],
  ["there is no Linear key", "issues: LAB\n", (t) => setEnv(t, "LINEAR_API_KEY", undefined), "How many open issues of the Linear team LAB still have the label Space/<old> couldn't be read, and the watch of <repo> starts none of them from Todo until they have Space/<now>: LINEAR_API_KEY isn't set"],
  ["Linear fails", "issues: LAB\n", (t) => void linearInTurn(t, []), "How many open issues of the Linear team LAB still have the label Space/<old> couldn't be read, and the watch of <repo> starts none of them from Todo until they have Space/<now>: Linear couldn't list the open issues of the team LAB: It wasn't to be asked again."],
  ["the repo's issues are on GitHub", "issues: github\n", (t) => void linearInTurn(t, []), null],
];

for (const [what, yaml, linear, says] of LABEL_LEFT) {
  test(`when ${what}, hive space rename renames the space and ${says === null ? "says nothing of Linear" : "says what it can of the issues with the old label"}`, (t) => {
    const { checkout, commitToOrigin, old, now } = toRename(t);
    commitToOrigin("hive.yaml", yaml);
    linear(t, old);
    const stdout = renames(checkout, old, now);
    if (says === null) assert.ok(!stdout.includes("Linear"), stdout);
    else assert.ok(stdout.includes(`\nLeft as it is:\n  ${says.replaceAll("<old>", old).replaceAll("<now>", now).replaceAll("<repo>", checkout)}`), stdout);
  });
}

test("when a hive watch runs for the repo, hive space rename says to start it again", (t) => {
  const { checkout, old, now } = toRename(t);
  t.after(lockWatch(checkout)!);
  const stdout = renames(checkout, old, now);
  assert.ok(stdout.endsWith(`\nLeft as it is:\n  A hive watch runs for ${checkout}. Start it again, so that it goes by the space's new name.\n`), stdout);
});

test("hive space rename --dry-run says what it would rename and changes nothing, and --json gives what it renamed for a program", (t) => {
  const { checkout, old, now, from, to } = toRename(t);
  const before = spaces();
  const dry = hive(checkout, "space", "rename", old, now, "--dry-run");
  assert.equal(dry.stderr, "");
  assert.equal(dry.status, 0);
  assert.equal(dry.stdout, `The space ${old} would be renamed to ${now}: ${from} → ${to}, but --dry-run writes nothing\n`);
  assert.deepEqual(spaces(), before);
  const expected = (written: boolean) => ({ space: old, folder: to, written, hiveYaml: { removed: [], added: [] }, links: { made: [], removed: [] }, untouched: [], renamed: { from, to } });
  for (const dryRun of [true, false]) {
    const { status, stdout, stderr } = hive(checkout, "space", "rename", old, now, "--json", ...(dryRun ? ["--dry-run"] : []));
    assert.equal(stderr, "");
    assert.equal(status, 0);
    assert.deepEqual(JSON.parse(stdout), expected(!dryRun));
    assert.equal(existsSync(from), dryRun);
    assert.equal(existsSync(to), !dryRun);
  }
});

/** What Linear answers to the lookup of the team LAB. */
const TEAM_LAB = { teams: { nodes: [{ id: "team-lab", key: "LAB", name: "Lab" }] } };

/** What Linear answers to the lookup of the team OPS. */
const TEAM_OPS = { teams: { nodes: [{ id: "team-ops", key: "OPS", name: "Ops" }] } };

/** What Linear answers to a lookup of the label `name` in the group Space, with the own label of that name of the team with the id `team`, or with the whole workspace's when that is null, or none. The id of LAB's is `label-<name>`, and of another `<team>-<name>`. */
function spaceLabel(name: string, there: boolean, team: string | null = "team-lab"): object {
  const id = team === "team-lab" ? `label-${name}` : `${team ?? "workspace"}-${name}`;
  return { issueLabels: { nodes: there ? [{ id, name, parent: { name: "Space" }, team: team === null ? null : { id: team } }] : [] } };
}

/** What Linear answers, in turn, to hive space rename --label of `old` to `now` that renames the label, in LAB or in the team that `team` looks up, whose id is `id`. */
const RENAMES_LABEL = (old: string, now: string, team: object = TEAM_LAB, id: string | null = "team-lab"): object[] => [team, spaceLabel(old, true, id), spaceLabel(now, false), { issueLabelUpdate: { success: true } }];

/** Whether a request to Linear is the one that renames a label. */
const renamesLabel = ({ query }: { query: string }) => query.includes("issueLabelUpdate");

test("hive space rename --label renames the label in Linear and then the folder, and says both", (t) => {
  const { checkout, commitToOrigin, old, now, from, to } = toRename(t);
  commitToOrigin("hive.yaml", "issues: LAB\n");
  const asked = linearInTurn(t, RENAMES_LABEL(old, now));
  const { status, stdout, stderr } = hive(checkout, "space", "rename", old, now, "--label");
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.equal(stdout, `Renamed the space ${old} to ${now}: ${from} → ${to}\nRenamed the label Space/${old} to Space/${now} in Linear.\n`);
  assert.equal(existsSync(from), false);
  assert.ok(existsSync(path.join(to, "hive.yaml")));
  const requests = asked();
  assert.equal(requests.length, 4);
  assert.ok(renamesLabel(requests[3]!), requests[3]!.query);
  assert.deepEqual(requests[3]!.variables, { id: `label-${old}`, name: now });
});

test("when the team has no label Space/<space>, hive space rename --label renames the folder and says that there was none to rename", (t) => {
  const { checkout, commitToOrigin, old, now } = toRename(t);
  commitToOrigin("hive.yaml", "issues: LAB\n");
  const asked = linearInTurn(t, [TEAM_LAB, spaceLabel(old, false)]);
  const { status, stdout, stderr } = hive(checkout, "space", "rename", old, now, "--label");
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.ok(stdout.endsWith(`\nLinear has no label Space/${old} in the repo's team, so there was none to rename.\n`), stdout);
  assert.equal(existsSync(path.join(SPACES, old)), false);
  assert.ok(existsSync(path.join(SPACES, now, "hive.yaml")));
  assert.equal(asked().filter(renamesLabel).length, 0);
});

/**
 * Each row is what is wrong, what the repo's hive.yaml on origin says, or null
 * for none, what is done to the space, which gives the name that it is renamed
 * to, what Linear answers in turn to each run, or null for no key, whether it
 * is refused with --dry-run too, and what hive says of it, with `<old>` and
 * `<now>` for the names.
 */
const LABEL_REFUSED: [what: string, yaml: string | null, prepare: (t: TestContext, space: string, now: string) => string, answers: ((old: string, now: string) => object[]) | null, dry: boolean, says: string][] = [
  ["there is no Linear key", "issues: LAB\n", (_, __, now) => now, null, true, "LINEAR_API_KEY isn't set"],
  ["Linear fails", "issues: LAB\n", (_, __, now) => now, () => [], true, "the label in Linear couldn't be renamed: Linear couldn't look for the team LAB: It wasn't to be asked again."],
  ["Linear has no such team", "issues: LAB\n", (_, __, now) => now, () => [{ teams: { nodes: [] } }], true, "Linear has no team with the key LAB"],
  ["Linear refuses to rename the label", "issues: LAB\n", (_, __, now) => now, (old, now) => [...RENAMES_LABEL(old, now).slice(0, 3), { issueLabelUpdate: { success: false } }], false, "Linear couldn't rename the label Space/<old> to Space/<now> in the team LAB: it gave no reason"],
  ["the team has the new label already", "issues: LAB\n", (_, __, now) => now, (old, now) => [TEAM_LAB, spaceLabel(old, true), spaceLabel(now, true)], true, "The Linear team LAB has the label Space/<now> already"],
  ["the space has no repo", "issues: LAB\n", (_, space, now) => (rmSync(path.join(space, "repos"), { recursive: true }), now), () => [], true, "the space has no repo"],
  ["the repo's issues are on GitHub", "issues: github\n", (_, __, now) => now, () => [], true, "names no Linear team in issues, but github, so there is no label in Linear to rename"],
  ["the repo's hive.yaml names no issues", null, (_, __, now) => now, () => [], true, "names no Linear team in issues, so there is no label in Linear to rename"],
  ["the new name is taken", "issues: LAB\n", (t) => path.basename(inSpace(t, clonedRepo(t, { space: false }).checkout, { name: "taken-label" })), () => [], true, `${SPACES}/taken-label is there already`],
];

for (const [what, yaml, prepare, answers, dry, says] of LABEL_REFUSED) {
  test(`when ${what}, hive space rename --label says why, with exit 1, and renames neither the label nor the folder, also with --json`, (t) => {
    const { checkout, commitToOrigin, space, old, now: free } = toRename(t);
    if (yaml !== null) commitToOrigin("hive.yaml", yaml);
    const now = prepare(t, space, free);
    const expected = says.replaceAll("<old>", old).replaceAll("<now>", now);
    const sent = answers === null ? [] : answers(old, now).filter((answer) => "issueLabelUpdate" in answer);
    const before = spaces();
    for (const more of [[], ["--json"], ...(dry ? [["--dry-run"]] : [])]) {
      let asked = (): { query: string }[] => [];
      if (answers === null) setEnv(t, "LINEAR_API_KEY", undefined);
      else asked = linearInTurn(t, answers(old, now));
      const { status, stdout, stderr } = hive(checkout, "space", "rename", old, now, "--label", ...more);
      assert.equal(status, 1, stderr);
      const json = more[0] === "--json";
      assert.equal(json ? stderr : stdout, "");
      const refused = json ? (JSON.parse(stdout) as { refused: string }).refused : stderr;
      assert.ok(refused.startsWith(`The space ${old} can't be renamed to ${now}, since `), refused);
      assert.ok(refused.includes(expected), `${expected} is in ${refused}`);
      assert.equal(asked().filter(renamesLabel).length, more[0] === "--dry-run" ? 0 : sent.length); // Sent only where Linear refuses it.
      assert.deepEqual(spaces(), before);
    }
  });
}

test("hive space rename --label --dry-run looks in Linear and changes nothing, and --json gives the label, or null when there was none", (t) => {
  const { checkout, commitToOrigin, old, now, from, to } = toRename(t);
  commitToOrigin("hive.yaml", "issues: LAB\n");
  const before = spaces();
  let asked = linearInTurn(t, RENAMES_LABEL(old, now));
  const dry = hive(checkout, "space", "rename", old, now, "--label", "--dry-run");
  assert.equal(dry.stderr, "");
  assert.equal(dry.status, 0);
  assert.equal(dry.stdout, `The space ${old} would be renamed to ${now}: ${from} → ${to}, but --dry-run writes nothing\nThe label Space/${old} would be renamed to Space/${now} in Linear, but --dry-run changes nothing there.\n`);
  assert.equal(asked().length, 3); // The team, the old label and the new one.
  assert.equal(asked().filter(renamesLabel).length, 0);
  assert.deepEqual(spaces(), before);

  const expected = (written: boolean, label: object | null) => ({ space: old, folder: to, written, hiveYaml: { removed: [], added: [] }, links: { made: [], removed: [] }, untouched: [], renamed: { from, to }, label });
  linearInTurn(t, [TEAM_LAB, spaceLabel(old, false)]);
  const none = hive(checkout, "space", "rename", old, now, "--label", "--dry-run", "--json");
  assert.equal(none.stderr, "");
  assert.equal(none.status, 0);
  assert.deepEqual(JSON.parse(none.stdout), expected(false, null));
  assert.deepEqual(spaces(), before);

  asked = linearInTurn(t, RENAMES_LABEL(old, now));
  const done = hive(checkout, "space", "rename", old, now, "--label", "--json");
  assert.equal(done.stderr, "");
  assert.equal(done.status, 0);
  assert.deepEqual(JSON.parse(done.stdout), expected(true, { from: `Space/${old}`, to: `Space/${now}` }));
  assert.equal(asked().filter(renamesLabel).length, 1);
  assert.equal(existsSync(from), false);
  assert.equal(existsSync(to), true);
});

/** The space of toRename with a second repo, linked in its repos as `link`. `yaml` and `second` are what the hive.yaml of the first and of the second say on origin, each null for none. `repos` has the main folder of both, in order. */
function twoToRename(t: TestContext, yaml: string | null, second: string | null, link = "api") {
  const first = toRename(t);
  const other = clonedRepo(t, { space: false });
  symlinkSync(other.checkout, path.join(first.space, "repos", link));
  if (yaml !== null) first.commitToOrigin("hive.yaml", yaml);
  if (second !== null) other.commitToOrigin("hive.yaml", second);
  return { ...first, repos: [first.checkout, other.checkout].sort() };
}

/** What Linear answers, in turn, to a look at the team OPS that finds the label `old` and no `now`. */
const ASKS_OPS = (old: string, now: string): object[] => RENAMES_LABEL(old, now, TEAM_OPS, "team-ops").slice(0, 3);

/** The same of the team LAB. */
const ASKS_LAB = (old: string, now: string): object[] => RENAMES_LABEL(old, now).slice(0, 3);

/** Each row is what the space's two repos are, what the second's hive.yaml says where the first's names LAB, the name of its link, what Linear answers in turn, what it is asked, by the variables of each request, and what hive says that it left as it is, with `<old>` for the space's name, or null for nothing, and whether a hive watch runs for each repo, which it then says to start again. */
const TWO_REPOS: [what: string, second: string, link: string, answers: (old: string, now: string) => object[], asks: (old: string, now: string) => object[], left: string | null, watched?: true][] = [
  ["name the same team", "issues: LAB\n", "api", RENAMES_LABEL, (old, now) => [{ key: "LAB" }, { name: old }, { name: now }, { id: `label-${old}`, name: now }], null],
  ["name the same team, and a hive watch runs for each", "issues: LAB\n", "api", RENAMES_LABEL, (old, now) => [{ key: "LAB" }, { name: old }, { name: now }, { id: `label-${old}`, name: now }], null, true],
  [
    "name two teams",
    "issues: OPS\n",
    "api",
    (old, now) => [...ASKS_LAB(old, now), ...ASKS_OPS(old, now), ...RENAMES_LABEL(old, now), ...RENAMES_LABEL(old, now, TEAM_OPS, "team-ops")],
    (old, now) => [
      ...["LAB", "OPS"].flatMap((key) => [{ key }, { name: old }, { name: now }]),
      ...[{ key: "LAB" }, { name: old }, { name: now }, { id: `label-${old}`, name: now }],
      ...[{ key: "OPS" }, { name: old }, { name: now }, { id: `team-ops-${old}`, name: now }],
    ],
    null,
  ],
  ["name a team and GitHub", "issues: github\n", "api", RENAMES_LABEL, (old, now) => [{ key: "LAB" }, { name: old }, { name: now }, { id: `label-${old}`, name: now }], null],
  [
    "name two teams, and only one has the label",
    "issues: OPS\n",
    "api",
    (old, now) => [...ASKS_LAB(old, now), TEAM_OPS, spaceLabel(old, false), ...RENAMES_LABEL(old, now)],
    (old, now) => [{ key: "LAB" }, { name: old }, { name: now }, { key: "OPS" }, { name: old }, { key: "LAB" }, { name: old }, { name: now }, { id: `label-${old}`, name: now }],
    "The Linear team OPS has no label Space/<old> to rename.",
  ],
  [
    "name two teams that share a label of the whole workspace",
    "issues: OPS\n",
    "api",
    (old, now) => [...RENAMES_LABEL(old, now, TEAM_LAB, null).slice(0, 3), ...RENAMES_LABEL(old, now, TEAM_OPS, null).slice(0, 3), ...RENAMES_LABEL(old, now, TEAM_LAB, null), TEAM_OPS, spaceLabel(old, false)],
    (old, now) => [...["LAB", "OPS"].flatMap((key) => [{ key }, { name: old }, { name: now }]), { key: "LAB" }, { name: old }, { name: now }, { id: `workspace-${old}`, name: now }, { key: "OPS" }, { name: old }],
    null,
  ],
  [
    "name two teams, and the link of one starts with a dot",
    "issues: OPS\n",
    ".dotfiles",
    (old, now) => [TEAM_LAB, spaceLabel(old, false), ...ASKS_OPS(old, now), ...RENAMES_LABEL(old, now, TEAM_OPS, "team-ops")],
    (old, now) => [{ key: "LAB" }, { name: old }, { key: "OPS" }, { name: old }, { name: now }, { key: "OPS" }, { name: old }, { name: now }, { id: `team-ops-${old}`, name: now }],
    "The Linear team LAB has no label Space/<old> to rename.",
  ],
];

for (const [what, second, link, answers, asks, left, watched] of TWO_REPOS) {
  test(`when the space's two repos ${what}, hive space rename --label asks each team first, and renames the label and then the folder`, (t) => {
    const { checkout, old, now, from, to, repos } = twoToRename(t, "issues: LAB\n", second, link);
    if (watched) for (const repo of repos) t.after(lockWatch(repo)!);
    const asked = linearInTurn(t, answers(old, now));
    const { status, stdout, stderr } = hive(checkout, "space", "rename", old, now, "--label");
    assert.equal(stderr, "");
    assert.equal(status, 0);
    const notes = [...(left === null ? [] : [left.replaceAll("<old>", old)]), ...(watched ? repos.map((repo) => `A hive watch runs for ${repo}. Start it again, so that it goes by the space's new name.`) : [])];
    const says = notes.length === 0 ? "" : `Left as it is:\n${notes.map((note) => `  ${note}\n`).join("")}`;
    assert.equal(stdout, `Renamed the space ${old} to ${now}: ${from} → ${to}\nRenamed the label Space/${old} to Space/${now} in Linear.\n${says}`);
    assert.deepEqual(asked().map(({ variables }) => variables), asks(old, now));
    assert.equal(existsSync(from), false);
    assert.ok(existsSync(path.join(to, "hive.yaml")));
  });
}

test("hive space rename --label --dry-run on repos of two teams only looks in both, and --json gives one label, or null when neither team has it", (t) => {
  const { checkout, old, now } = twoToRename(t, "issues: LAB\n", "issues: OPS\n");
  const before = spaces();
  const rename = (...more: string[]) => {
    const { status, stdout, stderr } = hive(checkout, "space", "rename", old, now, "--label", "--dry-run", ...more);
    assert.equal(stderr, "");
    assert.equal(status, 0);
    assert.deepEqual(spaces(), before);
    return stdout;
  };
  const asked = linearInTurn(t, [...ASKS_LAB(old, now), ...ASKS_OPS(old, now)]);
  const both = JSON.parse(rename("--json")) as { label: object; untouched: string[] };
  assert.deepEqual([both.label, both.untouched], [{ from: `Space/${old}`, to: `Space/${now}` }, []]);
  assert.ok(!("teams" in both));
  assert.equal(asked().length, 6);
  assert.equal(asked().filter(renamesLabel).length, 0);

  const neither = [TEAM_LAB, spaceLabel(old, false), TEAM_OPS, spaceLabel(old, false)];
  linearInTurn(t, neither);
  const none = JSON.parse(rename("--json")) as { label: null; untouched: string[] };
  assert.deepEqual([none.label, none.untouched], [null, []]);
  linearInTurn(t, neither);
  const plain = rename();
  assert.ok(plain.endsWith(`\nLinear has no label Space/${old} in the repos' teams, so there was none to rename.\n`), plain);
});

/** What Linear answers, in turn, when it refuses to rename the label in OPS once it is renamed in LAB. */
const OPS_REFUSES = (old: string, now: string): object[] => [...ASKS_LAB(old, now), ...ASKS_OPS(old, now), ...RENAMES_LABEL(old, now), ...ASKS_OPS(old, now), { issueLabelUpdate: { success: false } }];

/** Each row is what is wrong, what the hive.yaml of each of the space's two repos says, what Linear answers in turn, the variables of each request that renames a label, and all that hive says of it, with `<old>` and `<now>` for the names. */
const TWO_REFUSED: [what: string, yamls: [string | null, string | null], answers: (old: string, now: string) => object[], renames: (old: string, now: string) => object[], says: string[]][] = [
  [
    "the second of two teams has the new label already",
    ["issues: LAB\n", "issues: OPS\n"],
    (old, now) => [...ASKS_LAB(old, now), TEAM_OPS, spaceLabel(old, true, "team-ops"), spaceLabel(now, true, "team-ops")],
    () => [],
    ["The Linear team OPS has the label Space/<now> already"],
  ],
  [
    "Linear refuses to rename the label in the second of two teams",
    ["issues: LAB\n", "issues: OPS\n"],
    (old, now) => [...OPS_REFUSES(old, now), ...RENAMES_LABEL(now, old)],
    (old, now) => [{ id: `label-${old}`, name: now }, { id: `team-ops-${old}`, name: now }, { id: `label-${now}`, name: old }],
    ["Linear couldn't rename the label Space/<old> to Space/<now> in the team OPS: it gave no reason", "The label Space/<now> in Linear was renamed back to Space/<old> in the team LAB."],
  ],
  [
    "Linear refuses to rename the label in the second of two teams, and then to rename the first's back",
    ["issues: LAB\n", "issues: OPS\n"],
    OPS_REFUSES,
    (old, now) => [{ id: `label-${old}`, name: now }, { id: `team-ops-${old}`, name: now }],
    ["in the team OPS: it gave no reason", "The label in Linear is Space/<now> now in the team LAB, and couldn't be renamed back to Space/<old>: Linear couldn't look for the team LAB", "Rename it back by hand in Linear."],
  ],
  ["neither of two repos names a Linear team", ["issues: github\n", null], () => [], () => [], ["none of the space's repos names a Linear team in issues", ": github\n", ": none\n"]],
  ["the hive.yaml of one of two repos can't be read", ["issues: LAB\n", "issues: [\n"], () => [], () => [], ["on origin couldn't be read, so hive can't tell which Linear team's label to rename"]],
];

for (const [what, yamls, answers, renames, says] of TWO_REFUSED) {
  test(`when ${what}, hive space rename --label says why, with exit 1, and leaves the labels and the folder as they were, also with --json`, (t) => {
    const { checkout, old, now } = twoToRename(t, ...yamls);
    const before = spaces();
    for (const json of [false, true]) {
      const asked = linearInTurn(t, answers(old, now));
      const { status, stdout, stderr } = hive(checkout, "space", "rename", old, now, "--label", ...(json ? ["--json"] : []));
      assert.equal(status, 1, stderr);
      assert.equal(json ? stderr : stdout, "");
      const refused = json ? (JSON.parse(stdout) as { refused: string }).refused : stderr;
      assert.ok(refused.startsWith(`The space ${old} can't be renamed to ${now}, since `), refused);
      for (const one of says) {
        const expected = one.replaceAll("<old>", old).replaceAll("<now>", now);
        assert.ok(refused.includes(expected), `${expected} is in ${refused}`);
      }
      assert.deepEqual(asked().filter(renamesLabel).map(({ variables }) => variables), renames(old, now));
      if (answers(old, now).length === 0) assert.equal(asked().length, 0);
      assert.deepEqual(spaces(), before);
    }
  });
}

test("a card under way through the space's own factory stops hive space rename also in a repo whose link starts with a dot", (t) => {
  const { checkout, space, old, now } = toRename(t, ["small"]);
  const dotted = clonedRepo(t, { space: false }).checkout;
  symlinkSync(dotted, path.join(space, "repos/.dotfiles"));
  const { folder } = makeWorktree(dotted, "A card");
  saveRun({ ...newRun("A card", folder), factory: path.join(space, "factories/small") });
  const { status, stderr } = hive(checkout, "space", "rename", old, now);
  assert.equal(status, 1, stderr);
  assert.ok(stderr.includes(`would lose them:\n  ${folder}\n`), stderr);
  assert.ok(existsSync(space));
});

/** A page of open issues, as Linear gives it: one with the label Space/<old>, and one with another. */
const ONE_LEFT = (old: string) => ({ issues: { nodes: [openIssue(1, [old]), openIssue(2, ["other"])], pageInfo: { hasNextPage: false } } });

/** The same, with two that have the label. */
const TWO_LEFT = (old: string) => ({ issues: { nodes: [openIssue(3, [old]), openIssue(4, [old])], pageInfo: { hasNextPage: false } } });

/** What hive says when Linear has ONE_LEFT for LAB, which one repo names, and when it has TWO_LEFT for OPS. */
const SAYS_LAB = "1 open issue of the Linear team LAB still has the label Space/<old>, so the watch of <first> won't start it from Todo until it has Space/<now>.";
const SAYS_OPS = "2 open issues of the Linear team OPS still have the label Space/<old>, so the watch of <second> won't start them from Todo until they have Space/<now>.";
const SAYS_BOTH = "1 open issue of the Linear team LAB still has the label Space/<old>, so the watches of <both> won't start it from Todo until it has Space/<now>.";

/** Each row is how the space's two repos are, the hive.yaml of the second, where the first's names LAB, what Linear answers in turn, with null for no answer, the teams whose issues it is asked for, the first line of each note of what hive left, with `<old>` and `<now>` for the names and `<first>`, `<second>` and `<both>` for the repos, `<both>` in the order of their folders, and what else is done to the space first, if anything. */
const TWO_COUNTED: [what: string, second: string, answers: (old: string) => (object | null)[], teams: string[], says: string[], prepare?: (t: TestContext, space: string, repos: string[]) => void][] = [
  ["name the same team", "issues: LAB\n", (old) => [ONE_LEFT(old)], ["LAB"], [SAYS_BOTH]],
  ["name two teams", "issues: OPS\n", (old) => [ONE_LEFT(old), TWO_LEFT(old)], ["LAB", "OPS"], [SAYS_LAB, SAYS_OPS]],
  [
    "name a team and have a hive.yaml that can't be read",
    "issues: [\n",
    (old) => [ONE_LEFT(old)],
    ["LAB"],
    ["The hive.yaml of <second> on origin couldn't be read, so hive can't tell whether open issues in Linear still have the label Space/<old>, which the watch of <second> won't start from Todo until they have Space/<now>: hive.yaml on origin's default branch can't be used:", SAYS_LAB],
  ],
  [
    "name the same team, which Linear gives no answer for",
    "issues: LAB\n",
    () => [null],
    ["LAB"],
    ["How many open issues of the Linear team LAB still have the label Space/<old> couldn't be read, and the watches of <both> start none of them from Todo until they have Space/<now>: Linear couldn't list the open issues of the team LAB: it gave no answer"],
  ],
  [
    "name two teams, and Linear gives no answer for the first",
    "issues: OPS\n",
    (old) => [null, TWO_LEFT(old)],
    ["LAB", "OPS"],
    ["How many open issues of the Linear team LAB still have the label Space/<old> couldn't be read, and the watch of <first> starts none of them from Todo until they have Space/<now>: Linear couldn't list the open issues of the team LAB: it gave no answer", SAYS_OPS],
  ],
  [
    "name the same team, beside a stray .DS_Store and a link that leads nowhere",
    "issues: LAB\n",
    (old) => [ONE_LEFT(old)],
    ["LAB"],
    [SAYS_BOTH],
    (_, space) => {
      writeFileSync(path.join(space, "repos/.DS_Store"), "");
      symlinkSync(path.join(space, "nowhere"), path.join(space, "repos/gone"));
    },
  ],
  [
    "name the same team, beside a link to a folder that is in no git checkout",
    "issues: LAB\n",
    (old) => [ONE_LEFT(old)],
    ["LAB"],
    [SAYS_BOTH],
    (_, space, repos) => symlinkSync(path.dirname(repos[0]!), path.join(space, "repos/plain")),
  ],
  [
    "name the same team, beside links that lead to themselves",
    "issues: LAB\n",
    (old) => [ONE_LEFT(old)],
    ["LAB"],
    [SAYS_BOTH],
    (_, space) => ["loop", ".loop"].forEach((name) => symlinkSync(name, path.join(space, "repos", name))),
  ],
  [
    "name the same team, beside links to a repo's own .git, to a bare repo in a checkout and to a folder whose .git leads to a bare repo",
    "issues: LAB\n",
    (old) => [ONE_LEFT(old)],
    ["LAB"],
    [SAYS_BOTH],
    (_, space, repos) => {
      const project = path.join(path.dirname(repos[0]!), "project");
      git(repos[0]!, "init", "--quiet", "--bare", "inner.git");
      git(path.dirname(project), "init", "--quiet", "--bare", "project/.bare");
      writeFileSync(path.join(project, ".git"), "gitdir: ./.bare\n");
      symlinkSync(path.join(repos[0]!, ".git"), path.join(space, "repos/own"));
      symlinkSync(path.join(repos[0]!, "inner.git"), path.join(space, "repos/inner"));
      symlinkSync(project, path.join(space, "repos/project"));
    },
  ],
  [
    "name the same team, and one has its files in another folder, by core.worktree",
    "issues: LAB\n",
    (old) => [ONE_LEFT(old)],
    ["LAB"],
    [SAYS_BOTH],
    (_, __, repos) => {
      const files = path.join(path.dirname(repos[1]!), "files");
      mkdirSync(files);
      git(repos[1]!, "config", "core.worktree", files);
    },
  ],
  [
    "name the same team, and one is a git folder that isn't called .git, with its files in another folder",
    "issues: LAB\n",
    (old) => [ONE_LEFT(old)],
    ["LAB"],
    [SAYS_BOTH],
    (_, __, repos) => git(gitFolderOf(repos[1]!), "config", "core.worktree", path.join(path.dirname(repos[1]!), "files")),
  ],
  [
    "name the same team, beside a second link to one and a link to a worktree of it",
    "issues: LAB\n",
    (old) => [ONE_LEFT(old)],
    ["LAB"],
    [SAYS_BOTH],
    (_, space, repos) => {
      symlinkSync(repos[0]!, path.join(space, "repos/again"));
      symlinkSync(makeWorktree(repos[0]!, "A card").folder, path.join(space, "repos/worktree"));
    },
  ],
  [
    "name the same team, and a hive watch runs for each",
    "issues: LAB\n",
    (old) => [ONE_LEFT(old)],
    ["LAB"],
    [SAYS_BOTH, ...["<one>", "<other>"].map((repo) => `A hive watch runs for ${repo}. Start it again, so that it goes by the space's new name.`)],
    (t, _, repos) => repos.forEach((repo) => t.after(lockWatch(repo)!)),
  ],
];

for (const [what, second, answers, teams, says, prepare] of TWO_COUNTED) {
  test(`when the space's two repos ${what}, hive space rename counts the issues with the old label once for each team, and says what it couldn't read`, (t) => {
    const { checkout, space, old, now, repos } = twoToRename(t, "issues: LAB\n", second);
    prepare?.(t, space, repos);
    const asked = linearInTurn(t, answers(old));
    const stdout = renames(checkout, old, now);
    const names = { old, now, first: checkout, second: repos.find((one) => one !== checkout)!, both: repos.join(" and "), one: repos[0]!, other: repos[1]! };
    const expected = says.map((one) => Object.entries(names).reduce((text, [name, value]) => text.replaceAll(`<${name}>`, value), `  ${one}`));
    const [, left = ""] = stdout.split("\nLeft as it is:\n");
    assert.deepEqual(left.split("\n").filter((line) => line.startsWith("  ")), expected, stdout); // The other lines go on with a note.
    assert.deepEqual(asked().map(({ variables }) => (variables as { team: string }).team), teams);
  });
}
