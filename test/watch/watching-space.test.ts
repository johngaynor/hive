// Starts hive: watching
import assert from "node:assert/strict";
import { chmodSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { git } from "../../src/git/git.ts";
import { lockWatch } from "../../src/watch/file.ts";
import { clonedRepo, inSpace, linkLost, linkSecondRepo, whyBare } from "../fake-claude.ts";
import { hive } from "../fake-cli.ts";
import "../leftovers.ts";

/** What each repo's paragraph starts with, with the repo's folder for `<repo>`. */
const RUNS = "A hive watch runs for <repo>, and starts each issue in Todo of the Linear team LAB";
const NONE = "No hive watch runs for <repo>, ";
const UNUSABLE = "hive.yaml on origin's default branch can't be used:\n";

/** Makes a folder in `folder` whose .git leads to a new bare repo in it, and gives it back. */
function bareProject(folder: string): string {
  const project = path.join(folder, "project");
  git(folder, "init", "--quiet", "--bare", "project/.bare");
  writeFileSync(path.join(project, ".git"), "gitdir: ./.bare\n");
  return project;
}

/** Each row is a space of two repos: what its first repo by name, api, and its second have, as whether a watch runs for it and what its hive.yaml says, where a third link, web, leads, given the first's main folder, or null when there is none, how each one's paragraph starts, and the exit code. */
const SPACES: [what: string, api: [runs: boolean, yaml: string], own: [runs: boolean, yaml: string], web: ((first: string) => string) | null, says: [string, string], code: number][] = [
  ["a watch runs for both", [true, "issues: LAB\n"], [true, "issues: LAB\n"], null, [RUNS, RUNS], 0],
  ["a watch runs for only one", [false, "issues: LAB\n"], [true, "issues: LAB\n"], null, [NONE, RUNS], 0],
  ["a watch runs for both and the first is linked again after the second", [true, "issues: LAB\n"], [true, "issues: LAB\n"], (first) => first, [RUNS, RUNS], 0],
  ["a third link leads to a folder that is gone", [true, "issues: LAB\n"], [false, "issues: LAB\n"], (first) => path.join(first, "gone"), [RUNS, NONE], 0],
  ["a third link leads to a folder that is no checkout", [true, "issues: LAB\n"], [false, "issues: LAB\n"], (first) => path.dirname(first), [RUNS, NONE], 0],
  ["a third link leads to a folder whose .git leads to a bare repo", [true, "issues: LAB\n"], [false, "issues: LAB\n"], (first) => bareProject(path.dirname(first)), [RUNS, NONE], 0],
  ["the hive.yaml of the first can't be used", [true, "issues: [\n"], [true, "issues: LAB\n"], null, [UNUSABLE, RUNS], 1],
];
for (const [what, api, own, web, says, code] of SPACES) {
  test(`hive watching in the folder of a space with two repos says of each, by name, what it says in its main folder, when ${what}`, (t) => {
    const [first, second] = [api, own].map(([runs, yaml]) => {
      const { checkout, commitToOrigin } = clonedRepo(t, { space: false });
      commitToOrigin("hive.yaml", yaml);
      if (runs) t.after(lockWatch(checkout)!);
      return checkout;
    }) as [string, string];
    const space = inSpace(t, second); // Its link is called hive-…, so api comes before it, though it is linked after it, and web comes last.
    symlinkSync(first, path.join(space, "repos/api"));
    if (web !== null) symlinkSync(web(first), path.join(space, "repos/web"));

    const paragraphs = [first, second].map((checkout, i) => {
      const { stdout, stderr } = hive(checkout, "watching");
      const said = stdout + stderr; // The reason why it fails there is on stderr.
      assert.ok(said.startsWith(says[i]!.replace("<repo>", checkout)), said);
      return said;
    });
    const { status, stdout, stderr } = hive(space, "watching");
    assert.equal(stderr, "");
    assert.equal(stdout, paragraphs.join("\n"));
    assert.equal(status, code);
  });
}

/** Each row is why hive can't open the first repo of a space, what makes it so, given the link to it and its main folder, and how what hive says of it starts, given the folder that the link leads to. */
const CLOSED: [what: string, close: (t: TestContext, link: string, first: string) => void, why: (folder: string) => string][] = [
  ["the git folder of the first has a commondir", (_, __, first) => writeFileSync(path.join(first, ".git/commondir"), ""), (folder) => `hive runs no git in ${folder}, since the git folder of its repo, ${folder}/.git, has a commondir, `],
  ["the link to the first leads to a worktree whose .git is gone", (t, link) => linkLost(t, link), (folder) => `hive runs no git in the worktree ${folder}, since its .git leads to no git folder, `],
  ["git can't use the first's .git", (_, __, first) => rmSync(path.join(first, ".git/HEAD")), () => "fatal: not a git repository"],
  ["the first has files, and core.bare is on in its config", (_, __, first) => git(first, "config", "core.bare", "true"), (folder) => whyBare(folder)],
];
for (const [what, close, why] of CLOSED) {
  test(`hive watching in the folder of a space with two repos says why it can't open the first, and what it says of the second in its main folder, when ${what}`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout);
    const [first] = linkSecondRepo(t, space, checkout) as [string, string];
    const link = path.join(space, "repos/api");
    close(t, link, first);
    const own = hive(checkout, "watching");
    assert.equal(own.status, 0, own.stderr);
    const { status, stdout, stderr } = hive(space, "watching");
    assert.deepEqual([status, stderr], [1, ""]);
    assert.ok(stdout.startsWith(`hive can't open the repo api: ${why(realpathSync(link))}`), stdout);
    assert.deepEqual(stdout.split("\n\n").slice(1), [own.stdout]);
  });
}

test("hive watching in the folder of a space with two repos names the factory of each, when repo-factories names one for the first", (t) => {
  const [first, second] = [0, 1].map(() => {
    const { checkout, commitToOrigin } = clonedRepo(t, { space: false });
    commitToOrigin("hive.yaml", "issues: LAB\n");
    t.after(lockWatch(checkout)!);
    return checkout;
  }) as [string, string];
  const space = inSpace(t, second, { file: "factory: default\nrepo-factories:\n  api: space:small\n", factories: ["default", "small"] });
  symlinkSync(first, path.join(space, "repos/api"));
  const { status, stdout, stderr } = hive(space, "watching");
  assert.equal(status, 0, stderr);
  const [api, own] = stdout.split("\n\n") as [string, string];
  assert.ok(api.startsWith(RUNS.replace("<repo>", first)), api);
  assert.ok(api.trimEnd().endsWith(", through the space acme's factory small."), api);
  assert.ok(own.startsWith(RUNS.replace("<repo>", second)), own);
  assert.ok(own.trimEnd().endsWith(", through the space acme's factory default."), own);
});

/** Each row is a way that the links of a space can't be read, how its repos folder comes to that, and why hive then says that it can't. */
const UNREAD: [what: string, make: (repos: string) => void, why: RegExp][] = [
  ["a link leads to itself", (repos) => symlinkSync(path.join(repos, "loop"), path.join(repos, "loop")), /: ELOOP: .*\/repos\/loop'\n$/],
  ["its repos folder can't be read", (repos) => chmodSync(repos, 0o000), /: EACCES: .*\/repos'\n$/],
];
for (const [what, make, why] of UNREAD) {
  test(`hive watching in the folder of a space with two repos says why it can't tell which they are, and nothing of any, when ${what}`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout);
    linkSecondRepo(t, space, checkout);
    const repos = path.join(space, "repos");
    try {
      make(repos);
      const { status, stdout, stderr } = hive(space, "watching");
      assert.equal(stdout, "");
      assert.ok(stderr.startsWith("hive can't read your spaces, "), stderr);
      assert.match(stderr, why);
      assert.equal(status, 1);
    } finally {
      chmodSync(repos, 0o755); // So that the space can be cleared away.
    }
  });
}
