// Starts hive: none
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { makeTrialRepo, removeTrialRepo } from "../../src/bench/trial-repo.ts";
import { HiveError } from "../../src/error.ts";
import { fileOf, git, works } from "../../src/git/git.ts";
import { clonedRepo, commitAll, modeOf, setEnv } from "../fake-claude.ts";

/** The real repo of these tests, whose origin has the commits a, b and c in that order on its default branch, trunk. The checkout has them all, on a branch still called main, and a tag of a. */
interface Real {
  /** The folder that holds the others, where a trial's repo can be made too. */
  root: string;
  origin: string;
  checkout: string;
  a: string;
  b: string;
  c: string;
}

function realRepo(t: TestContext): Real {
  setEnv(t, "GIT_DEFAULT_HASH", "sha1"); // So that a hash has 40 characters, whatever git's own default is.
  const { origin, checkout, commitToOrigin } = clonedRepo(t, { space: false });
  const root = path.dirname(checkout);
  const a = git(checkout, "rev-parse", "HEAD");
  const other = path.join(root, "other"); // What commitToOrigin commits in.
  writeFileSync(path.join(other, ".gitattributes"), "*.txt filter=held\n"); // Such a filter does nothing until someone's settings say what it runs.
  git(other, "add", ".gitattributes");
  const b = commitToOrigin("b.txt", "B");
  const c = commitToOrigin("c.txt", "C");
  git(checkout, "pull", "--quiet", "--ff-only");
  git(checkout, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "tag.gpgSign=false", "tag", "--annotate", "--message=One", "v1", a);
  git(origin, "branch", "--move", "main", "trunk");
  return { root, origin, checkout, a, b, c };
}

/** Each file in `folder`, at any depth, with its text, or null when there is no such folder. */
function heldIn(folder: string): [file: string, text: string][] | null {
  if (!existsSync(folder)) return null;
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
  return files.sort().map((file) => [path.relative(folder, file), readFileSync(file, "utf8")]);
}

type Sets = (t: TestContext, real: Real) => void;

/** Puts `text` in the human's own git settings. */
const own = (text: (root: string) => string): Sets => (t, { root }) => {
  const file = path.join(root, "gitconfig");
  writeFileSync(file, text(root));
  setEnv(t, "GIT_CONFIG_GLOBAL", file);
};

/** Puts `text` in the settings of the real repo. */
const inRepo = (text: string): Sets => (_t, { checkout }) => appendFileSync(path.join(checkout, ".git/config"), text);

/** Puts a hook that refuses every push in the folder `hooks`. */
function refuseIn(hooks: string): void {
  mkdirSync(hooks, { recursive: true });
  writeFileSync(path.join(hooks, "pre-receive"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
}

/** Each row is what the human has set, and how. By each but the first, git would make another repo than it is to be, or none. */
const SETTINGS: [what: string, set: Sets][] = [
  ["nothing", () => {}],
  ["another name for a clone's remote and for a new repo's branch", own(() => "[clone]\n\tdefaultRemoteName = upstream\n[init]\n\tdefaultBranch = other\n")],
  ["a template for new repos with a hook that refuses", (t, real) => (refuseIn(path.join(real.root, "template/hooks")), own((root) => `[init]\n\ttemplateDir = ${root}/template\n`)(t, real))],
  ["a folder of hooks with one that refuses", (t, real) => (refuseIn(path.join(real.root, "hooks")), own((root) => `[core]\n\thooksPath = ${root}/hooks\n`)(t, real))],
  ["a filter that fails, as Git LFS's does without its files", own(() => '[filter "held"]\n\tclean = cat\n\tsmudge = false\n\trequired = true\n')],
  ["SHA-256 for new repos", (t) => setEnv(t, "GIT_DEFAULT_HASH", "sha256")],
  ["tags to go along with a push", inRepo("[push]\n\tfollowTags = true\n")],
  ["a push to be signed", inRepo("[push]\n\tgpgSign = true\n")],
  ["an option that a push gives its server", inRepo("[push]\n\tpushOption = ci.skip\n")],
];

for (const [what, set] of SETTINGS) {
  test(`a trial's repo is a clone whose origin has only the commit and its ancestors, when the human's git settings have ${what}`, (t) => {
    const real = realRepo(t);
    const { root, origin, checkout, a, b, c } = real;
    set(t, real);

    const folder = path.join(root, "bench/trial");
    const made = makeTrialRepo(checkout, b, folder);
    assert.deepEqual(made, { origin: path.join(folder, "origin.git"), repo: path.join(folder, "repo") });
    assert.deepEqual([path.dirname(folder), folder].map(modeOf), [0o700, 0o700], "only the user can open it, or the folder that was made for it");

    assert.equal(git(made.origin, "rev-parse", "--is-bare-repository"), "true");
    assert.equal(git(made.origin, "symbolic-ref", "HEAD"), "refs/heads/trunk");
    assert.equal(git(made.origin, "for-each-ref", "--format=%(refname) %(objectname)"), `refs/heads/trunk ${b}`, "it has no other branch and no tag");
    assert.equal(git(made.origin, "remote"), "");

    assert.equal(git(made.repo, "branch", "--show-current"), "trunk");
    assert.equal(git(made.repo, "rev-parse", "HEAD"), b);
    assert.equal(git(made.repo, "status", "--porcelain"), "");
    assert.deepEqual(readdirSync(made.repo).sort(), [".git", ".gitattributes", "b.txt"], "it has the files of the commit, and none of the one after it");
    assert.equal(git(made.repo, "remote"), "origin");
    assert.equal(git(made.repo, "remote", "get-url", "--all", "origin"), made.origin);
    assert.equal(git(made.repo, "remote", "get-url", "--push", "--all", "origin"), made.origin);

    for (const one of [made.origin, made.repo]) {
      assert.deepEqual(git(one, "rev-list", "--all").split("\n"), [b, a], `the commits of ${one}`);
      assert.ok(works(one, "cat-file", "-e", b));
      assert.equal(works(one, "cat-file", "-e", c), false, `${one} doesn't have the commit after it`);
      assert.equal(existsSync(fileOf(one, "objects/info/alternates")), false, `${one} reads no objects of another repo`);
      const config = git(one, "config", "--local", "--list");
      for (const elsewhere of [checkout, origin, "github.com"]) assert.ok(!config.includes(elsewhere), `the config of ${one} names ${elsewhere}: ${config}`);
    }
  });
}

test("the real repo is as it was after a trial's repo is made and removed, by a path from the current folder too", (t) => {
  const { root, checkout, b } = realRepo(t);
  const state = () => [["for-each-ref"], ["worktree", "list", "--porcelain"], ["remote", "--verbose"], ["config", "--local", "--list"]].map((args) => git(checkout, ...args));
  const before = state();
  const folder = path.join(root, "bench/trial");
  const given = path.relative(process.cwd(), folder);
  assert.equal(makeTrialRepo(checkout, b, given).repo, path.join(folder, "repo"));
  assert.deepEqual(state(), before);
  removeTrialRepo(given);
  assert.equal(existsSync(folder), false);
  assert.deepEqual(state(), before);
});

test("a submodule's commits go nowhere as a trial's repo is made, though the repo's settings have a push take them along", (t) => {
  const { root, checkout } = realRepo(t);
  const library = clonedRepo(t, { space: false }).origin;
  git(checkout, "submodule", "--quiet", "add", library, "lib");
  writeFileSync(path.join(checkout, "lib/new.txt"), "Not pushed");
  commitAll(path.join(checkout, "lib"));
  commitAll(checkout);
  git(checkout, "config", "push.recurseSubmodules", "on-demand");
  const before = git(library, "for-each-ref");
  const { repo } = makeTrialRepo(checkout, git(checkout, "rev-parse", "HEAD"), path.join(root, "trial"));
  assert.equal(git(library, "for-each-ref"), before);
  assert.equal(git(repo, "rev-parse", "HEAD"), git(checkout, "rev-parse", "HEAD"));
});

/** What makeTrialRepo is given. */
interface Given {
  checkout: string;
  commit: string;
  folder: string;
}

const NOWHERE = "0123456789abcdef0123456789abcdef01234567";

/** Each row is why no trial's repo is made, what makes it so, which gives back what makeTrialRepo is given in place of what works, and what hive says. */
const REFUSED: [why: string, spoil: (real: Real, folder: string) => Partial<Given>, says: (given: Given) => string][] = [
  ["the repo doesn't have the commit", () => ({ commit: NOWHERE }), ({ checkout }) => `git finds no commit ${NOWHERE} in the repo in ${checkout}.`],
  ["the commit is given by a branch's name", () => ({ commit: "main" }), () => "main isn't the 40-character hash of a commit."],
  ["the checkout is in no git repo", ({ root }) => ({ checkout: root }), ({ checkout }) => `git finds no checkout of a repo in ${checkout}.`],
  ["the repo is bare, with no checkout", ({ origin }) => ({ checkout: origin }), ({ checkout }) => `git finds no checkout of a repo in ${checkout}.`],
  [
    "the repo is a partial clone, which git would fetch into",
    ({ root, origin }) => {
      const checkout = path.join(root, "partial");
      git(origin, "config", "uploadpack.allowFilter", "true");
      git(root, "clone", "--quiet", "--filter=blob:none", `file://${origin}`, checkout);
      return { checkout };
    },
    ({ checkout }) => `The repo in ${checkout} is a partial clone, and git would fetch what it left out. Give a checkout that was cloned in full.`,
  ],
  [
    "the repo has no origin",
    ({ checkout }) => (git(checkout, "remote", "remove", "origin"), {}),
    ({ checkout }) => `The repo in ${checkout} has no remote called origin, which says what its default branch is called.`,
  ],
  [
    "the repo's origin is out of reach",
    ({ checkout }) => (git(checkout, "remote", "set-url", "origin", `${checkout}-gone`), {}),
    () => "GitHub couldn't be asked for the repo's default branch: ",
  ],
  [
    "the repo's origin has no default branch",
    ({ origin }) => (git(origin, "symbolic-ref", "HEAD", "refs/heads/gone"), {}),
    () => "The repo's origin has no default branch with a commit on it. Set one on GitHub.",
  ],
  [
    "the folder is there already",
    (_real, folder) => (mkdirSync(folder, { recursive: true }), writeFileSync(path.join(folder, "notes.txt"), "Mine"), {}),
    ({ folder }) => `There is something at ${folder} already, so no trial's repo is made there.`,
  ],
  [
    "a file is where the folder above it should be",
    (_real, folder) => (writeFileSync(path.dirname(folder), "A file"), {}),
    ({ folder }) => `Couldn't make a trial's repo in ${folder}: `,
  ],
  [
    "the repo is a shallow clone, which git doesn't push from",
    ({ root, origin }) => {
      const checkout = path.join(root, "shallow");
      git(root, "clone", "--quiet", "--depth=1", `file://${origin}`, checkout); // git takes no depth for a plain path.
      return { checkout, commit: git(checkout, "rev-parse", "HEAD") };
    },
    ({ folder }) => `Couldn't make a trial's repo in ${folder}: `,
  ],
];

for (const [why, spoil, says] of REFUSED) {
  test(`when ${why}, hive makes no trial's repo, says so and leaves nothing of its own in the folder`, (t) => {
    const real = realRepo(t);
    const folder = path.join(real.root, "bench/trial");
    const given: Given = { checkout: real.checkout, commit: real.b, folder, ...spoil(real, folder) };
    const before = heldIn(folder);
    assert.throws(
      () => makeTrialRepo(given.checkout, given.commit, given.folder),
      (error) => {
        assert.ok(error instanceof HiveError);
        const said = says(given);
        if (said.endsWith(": ")) assert.ok(error.message.startsWith(said) && error.message.length > said.length, error.message); // What git or the system says after it differs.
        else assert.equal(error.message, said);
        return true;
      },
    );
    assert.deepEqual(heldIn(folder), before);
  });
}

const NOT_ONE = " doesn't hold a trial's repo, which has both origin.git and repo in it, so nothing is removed.";

/** Makes the folders `names` in `folder`, each with a file in it. */
function fill(folder: string, ...names: string[]): void {
  for (const name of names) {
    mkdirSync(path.join(folder, name), { recursive: true });
    writeFileSync(path.join(folder, name, "HEAD"), "Mine");
  }
}

/** Each row is a folder that hive refuses to remove as a trial's repo, and what makes it at `folder`, with a folder `elsewhere` to use that isn't there yet. */
const KEPT: [what: string, make: (folder: string, elsewhere: string) => void][] = [
  ["a folder that isn't there", () => {}],
  ["a folder with only origin.git", (folder) => fill(folder, "origin.git")],
  ["a folder with only repo", (folder) => fill(folder, "repo")],
  ["a folder whose repo is a file", (folder) => (fill(folder, "origin.git"), writeFileSync(path.join(folder, "repo"), "A file"))],
  ["a folder whose repo is a link to a folder elsewhere", (folder, elsewhere) => (fill(folder, "origin.git"), fill(elsewhere, "repo"), symlinkSync(path.join(elsewhere, "repo"), path.join(folder, "repo")))],
  ["a link to a trial's repo", (folder, elsewhere) => (fill(elsewhere, "origin.git", "repo"), symlinkSync(elsewhere, folder))],
];

for (const [what, make] of KEPT) {
  test(`hive removes nothing when it is given ${what}`, (t) => {
    const { root } = realRepo(t);
    const [folder, elsewhere] = [path.join(root, "trial"), path.join(root, "elsewhere")];
    make(folder, elsewhere);
    const state = () => [heldIn(folder), heldIn(elsewhere)];
    const before = state();
    assert.throws(() => removeTrialRepo(`${folder}/`), (error) => error instanceof HiveError && error.message === `${folder}${NOT_ONE}`);
    assert.deepEqual(state(), before);
  });
}

/** Each row is a trial's repo that hive can't remove, and which folder of it, with which mode, keeps it from that. */
const STUCK: [what: string, shut: string, mode: number][] = [
  ["can't be opened", ".", 0o000],
  ["has a repo that can't be written", "repo", 0o500],
];

for (const [what, shut, mode] of STUCK) {
  test(`hive says why when it can't remove a trial's repo that ${what}`, { skip: process.getuid?.() === 0 && "root can remove every folder" }, (t) => {
    const folder = path.join(realRepo(t).root, "trial");
    fill(folder, "origin.git", "repo");
    const at = path.join(folder, shut);
    chmodSync(at, mode);
    try {
      const said = `Couldn't remove all of the trial's repo in ${folder}: `;
      assert.throws(() => removeTrialRepo(folder), (error) => error instanceof HiveError && error.message.startsWith(said) && error.message.length > said.length);
    } finally {
      chmodSync(at, 0o700); // So that the test's folder can be removed.
    }
    assert.equal(readFileSync(path.join(folder, "repo/HEAD"), "utf8"), "Mine");
  });
}
