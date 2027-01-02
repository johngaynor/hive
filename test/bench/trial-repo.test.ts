// Starts hive: none
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { trialAt } from "../../src/bench/folder.ts";
import { hiddenFrom, makeTrialRepo, removeTrialRepo } from "../../src/bench/trial-repo.ts";
import { HiveError } from "../../src/error.ts";
import { fileOf, git, works } from "../../src/git/git.ts";
import { clonedRepo, commands, commitAll, modeOf, setEnv } from "../fake-claude.ts";

/** The real repo of these tests, whose origin has the commits a, b, c and d in that order on its default branch, trunk. The checkout has them all but d, on a branch still called main, and a tag of a. */
interface Real {
  /** The folder that holds the others, where a trial's repo can be made too. */
  root: string;
  origin: string;
  checkout: string;
  a: string;
  b: string;
  c: string;
  /** The commit that only a fetch would bring into the checkout. */
  d: string;
}

function realRepo(t: TestContext): Real {
  setEnv(t, "GIT_DEFAULT_HASH", "sha1"); // So that a hash has 40 characters, whatever git's own default is.
  const { origin, checkout, commitToOrigin } = clonedRepo(t, { space: false });
  const root = path.dirname(checkout);
  const a = git(checkout, "rev-parse", "HEAD");
  const other = path.join(root, "other"); // What commitToOrigin commits in.
  writeFileSync(path.join(other, ".gitattributes"), "*.txt filter=held\n"); // Such a filter does nothing until someone's settings say what it runs.
  git(other, "add", ".gitattributes");
  const b = commitToOrigin("b.txt", "B\n");
  const c = commitToOrigin("c.txt", "C\n");
  git(checkout, "pull", "--quiet", "--ff-only");
  git(checkout, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "tag.gpgSign=false", "tag", "--annotate", "--message=One", "v1", a);
  const d = commitToOrigin("d.txt", "D\n");
  git(origin, "branch", "--move", "main", "trunk");
  return { root, origin, checkout, a, b, c, d };
}

/** What is at a path: null for nothing, the text of a file, where a link leads, or what is at each name in a folder. */
type Held = null | string | { [name: string]: Held };

function heldAt(at: string): Held {
  const there = lstatSync(at, { throwIfNoEntry: false });
  if (there === undefined) return null;
  if (there.isSymbolicLink()) return `leads to ${readlinkSync(at)}`;
  if (!there.isDirectory()) return readFileSync(at, "utf8");
  return Object.fromEntries(readdirSync(at).sort().map((name) => [name, heldAt(path.join(at, name))]));
}

/** Makes the folders `names` in `folder`, each with a file in it. */
function fill(folder: string, ...names: string[]): void {
  for (const name of names) {
    mkdirSync(path.join(folder, name), { recursive: true });
    writeFileSync(path.join(folder, name, "HEAD"), "Mine");
  }
}

/** Why a test that closes a folder is left out for root, or false for anyone else. */
const AS_ROOT = process.getuid?.() === 0 && "root can open and write every folder";

type Sets = (t: TestContext, real: Real) => void;

/** Puts `text` in the human's own git settings, in the .gitconfig of a home folder, where git finds them with no variable that names the file. */
const own = (text: (root: string) => string): Sets => (t, { root }) => {
  const home = path.join(root, "home");
  mkdirSync(home);
  writeFileSync(path.join(home, ".gitconfig"), text(root));
  setEnv(t, "HOME", home);
  setEnv(t, "GIT_CONFIG_GLOBAL", undefined);
};

/** Has hive start a git that first does `does`, in the shell. What it sets stands for what the computer or git's own build sets, which hive's environment doesn't show, and which a test can't change. */
const gitThat = (t: TestContext, does: string) => commands(t, { git: `${does}\nPATH="${process.env.PATH}" exec git "$@"` });

/** Puts `text` in a file called `name` beside the real repo, and gives back its path. */
function fileIn({ root }: Real, name: string, text: string): string {
  writeFileSync(path.join(root, name), text);
  return path.join(root, name);
}

/** Puts `text` in the settings of the real repo. */
const inRepo = (text: string): Sets => (_t, { checkout }) => appendFileSync(path.join(checkout, ".git/config"), text);

/** Sets environment variables, such as those that give git a setting. */
const inEnv = (variables: Record<string, string>): Sets => (t) => {
  for (const [name, value] of Object.entries(variables)) setEnv(t, name, value);
};

/** Puts a hook that refuses every push in the folder `hooks` beside the real repo, and gives back its path. */
function refuseIn({ root }: Real, hooks: string): string {
  mkdirSync(path.join(root, hooks), { recursive: true });
  writeFileSync(path.join(root, hooks, "pre-receive"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  return path.join(root, hooks);
}

/** Has the real repo ask its origin by a command, `served`, that serves the repo at the path after it, and not by its path, so that hive can still ask it, as it can GitHub, when git may not reach a repo by its path. */
const askBy = (served: string, { checkout, origin }: Real) => git(checkout, "remote", "set-url", "origin", `ext::${served} ${origin}`);

/** Each row is how a trial's repo is made, what is set then, and how the commit's hash is given when that isn't as git prints it. By each setting, git would make another repo than it is to be, or none. */
const MADE: [when: string, set: Sets, given?: (hash: string) => string][] = [
  ["with nothing of the human's set", () => {}],
  ["at a commit whose hash is given in capitals", () => {}, (hash) => hash.toUpperCase()],
  ["though the human's settings have another name for a clone's remote and for a new repo's branch", own(() => "[clone]\n\tdefaultRemoteName = upstream\n[init]\n\tdefaultBranch = other\n")],
  ["though the human's settings have a template for new repos with a hook that refuses", (t, real) => (refuseIn(real, "template/hooks"), own((root) => `[init]\n\ttemplateDir = ${root}/template\n`)(t, real))],
  ["though git's own template for new repos has a hook that refuses", (t, real) => gitThat(t, `export GIT_TEMPLATE_DIR="${path.dirname(refuseIn(real, "template/hooks"))}"`)],
  ["though the human's settings have a folder of hooks with one that refuses", (t, real) => (refuseIn(real, "hooks"), own((root) => `[core]\n\thooksPath = ${root}/hooks\n`)(t, real))],
  ["though the human's settings have a filter that fails, as Git LFS's does without its files", own(() => '[filter "held"]\n\tclean = cat\n\tsmudge = false\n\trequired = true\n')],
  ["though the human's settings have a push to that folder go elsewhere", own((root) => `[url "${root}/elsewhere/"]\n\tinsteadOf = ${root}/bench/\n`)],
  ["though the human's settings have only a push to that folder go elsewhere", own((root) => `[url "${root}/elsewhere/"]\n\tpushInsteadOf = ${root}/bench/\n`)],
  ["though the human's settings have git reach no repo by its path", (t, real) => {
    setEnv(t, "GIT_ALLOW_PROTOCOL", undefined); // The tests' own, which git takes over what its settings say.
    askBy("git %s", real);
    own(() => '[protocol "file"]\n\tallow = never\n[protocol "ext"]\n\tallow = always\n')(t, real);
  }],
  ["though the human's attributes file has files checked out with other line ends", (t, real) => {
    mkdirSync(path.join(real.root, "config/git"), { recursive: true });
    fileIn(real, "config/git/attributes", "*.txt text eol=crlf\n");
    setEnv(t, "XDG_CONFIG_HOME", path.join(real.root, "config"));
  }],
  ["though the computer's settings have files checked out with other line ends", (t, real) => gitThat(t, `export GIT_CONFIG_SYSTEM="${fileIn(real, "system", "[core]\n\tautocrlf = true\n")}"`)],
  // git has no variable that names the computer's attributes file, so this git takes one as the human's, by the setting that counts most, unless it is told to leave out the computer's.
  ["though the computer's attributes file has files checked out with other line ends", (t, real) => gitThat(t, `[ -n "$GIT_ATTR_NOSYSTEM" ] || set -- -c core.attributesFile="${fileIn(real, "system", "*.txt text eol=crlf\n")}" "$@"`)],
  ["though numbered settings in the environment have files checked out with other line ends", inEnv({ GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.autocrlf", GIT_CONFIG_VALUE_0: "true" })],
  ["though the settings that git -c hands on have files checked out with other line ends", inEnv({ GIT_CONFIG_PARAMETERS: "'core.autocrlf=true'" })],
  ["though the environment has git reach no repo by its path", (t, real) => (askBy("git %s", real), setEnv(t, "GIT_ALLOW_PROTOCOL", "ext"))],
  ["though the environment has git serve each repo's branches from a namespace", (t, real) => (askBy("env GIT_NAMESPACE= git %s", real), setEnv(t, "GIT_NAMESPACE", "other"))],
  ["though git by itself makes new repos with SHA-256", (t) => gitThat(t, "export GIT_DEFAULT_HASH=sha256")],
  ["though git finds its own programs only by the environment", (t, { checkout }) => (setEnv(t, "GIT_EXEC_PATH", git(checkout, "--exec-path")), gitThat(t, '[ -n "$GIT_EXEC_PATH" ] || { echo "git finds no programs" >&2; exit 128; }'))],
  ["though the real repo has a branch called by the commit's hash, at a newer commit", (_t, { checkout, b, c }) => git(checkout, "update-ref", `refs/heads/${b}`, c)],
  ["though the real repo's settings have tags go along with a push", inRepo("[push]\n\tfollowTags = true\n")],
  ["though the real repo's settings have a push signed", inRepo("[push]\n\tgpgSign = true\n")],
  ["though the real repo's settings have a push give its server an option", inRepo("[push]\n\tpushOption = ci.skip\n")],
  ["though a hive that was killed left the file beside it that says that it is being made", (_t, { root }) => (mkdirSync(path.join(root, "bench"), { mode: 0o700 }), writeFileSync(path.join(root, "bench/trial=1.hive-making"), ""))],
];

for (const [when, set, given = (hash: string) => hash] of MADE) {
  test(`a trial's repo is a clone whose origin has only the commit and its ancestors, ${when}`, (t) => {
    const real = realRepo(t);
    const { root, origin, checkout, a, b, c } = real;
    const env = { ...process.env };
    set(t, real);

    const folder = path.join(root, "bench/trial=1"); // A = in a path is where git would end the name of a setting that -c gives it.
    const made = makeTrialRepo(checkout, given(b), folder);
    for (const name of Object.keys({ ...env, ...process.env })) if (process.env[name] !== env[name]) setEnv(t, name, env[name]); // What the row set, so that the repo shows as it was made.
    assert.deepEqual(made, { origin: path.join(folder, "origin.git"), repo: path.join(folder, "repo") });
    assert.deepEqual([path.dirname(folder), folder].map(modeOf), [0o700, 0o700], "only the user can open it, or the folder that was made for it");
    assert.deepEqual(readdirSync(path.dirname(folder)), [path.basename(folder)], "nothing is left beside it");

    assert.equal(git(made.origin, "rev-parse", "--is-bare-repository"), "true");
    assert.equal(git(made.origin, "symbolic-ref", "HEAD"), "refs/heads/trunk");
    assert.equal(git(made.origin, "for-each-ref", "--format=%(refname) %(objectname)"), `refs/heads/trunk ${b}`, "it has no other branch and no tag");
    assert.equal(git(made.origin, "remote"), "");
    for (const hooks of [path.join(made.origin, "hooks"), path.join(made.repo, ".git/hooks")]) assert.equal(existsSync(path.join(hooks, "pre-receive")), false, `no template put a hook in ${hooks}`);

    assert.equal(git(made.repo, "branch", "--show-current"), "trunk");
    assert.equal(git(made.repo, "rev-parse", "HEAD"), b);
    assert.equal(git(made.repo, "status", "--porcelain"), "");
    assert.deepEqual(readdirSync(made.repo).sort(), [".git", ".gitattributes", "b.txt"], "it has the files of the commit, and none of the one after it");
    assert.equal(readFileSync(path.join(made.repo, "b.txt"), "utf8"), "B\n", "each file is as the commit has it");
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

test("the real repo, and another trial's, are as they were after a trial's repo is made and removed, by a path from the current folder too", (t) => {
  const { root, checkout, b, d } = realRepo(t);
  const bench = path.join(root, "bench");
  fill(bench, "other");
  const said = [["for-each-ref"], ["worktree", "list", "--porcelain"], ["remote", "--verbose"], ["config", "--local", "--list"]];
  const state = () => ({ said: said.map((args) => git(checkout, ...args)), hasFetched: works(checkout, "cat-file", "-e", d), other: heldAt(path.join(bench, "other")) });
  const before = state();
  assert.equal(before.hasFetched, false);
  const folder = path.join(bench, "trial");
  const given = path.relative(process.cwd(), folder);
  assert.equal(makeTrialRepo(checkout, b, given).repo, path.join(folder, "repo"));
  assert.deepEqual(state(), before);
  removeTrialRepo(given);
  assert.deepEqual(readdirSync(bench), ["other"]);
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

/** Each row is why no trial's repo is made, what makes it so, which gives back what makeTrialRepo is given in place of what works, what hive says, and whether that is so for anyone but root. The folder is to be made in one that holds another trial's. */
const REFUSED: [why: string, spoil: (real: Real, folder: string) => Partial<Given>, says: (given: Given) => string, notForRoot?: true][] = [
  ["only the repo's origin has the commit", ({ d }) => ({ commit: d }), ({ checkout, commit }) => `git finds no commit ${commit} in the repo in ${checkout}.`],
  ["the commit is given by a branch's name", () => ({ commit: "main" }), () => "main isn't the 40-character hash of a commit."],
  ["the checkout is in no git repo", ({ root }) => ({ checkout: root }), ({ checkout }) => `git finds no checkout of a repo in ${checkout}.`],
  ["the repo is bare, with no checkout", ({ origin }) => ({ checkout: origin }), ({ checkout }) => `git finds no checkout of a repo in ${checkout}.`],
  [
    "the repo is a partial clone, which git would fetch into",
    ({ root, origin }) => {
      const checkout = path.join(root, "partial");
      git(origin, "config", "uploadpack.allowFilter", "true");
      git(root, "clone", "--quiet", "--filter=blob:none", "--no-checkout", `file://${origin}`, checkout); // A checkout would fetch the files that are left out.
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
    (_real, folder) => (mkdirSync(folder), writeFileSync(path.join(folder, "notes.txt"), "Mine"), {}),
    ({ folder }) => `There is something at ${folder} already, so no trial's repo is made there.`,
  ],
  [
    "another hive is making one in the folder, whose file that says so stays beside it", // REFUSED's test compares all that is there before and after.
    (_real, folder) => (begin(folder), {}),
    ({ folder }) => `There is something at ${folder} already, so no trial's repo is made there.`,
  ],
  [
    "a link that leads nowhere is where the folder should be",
    ({ root }, folder) => (symlinkSync(path.join(root, "gone"), folder), {}),
    ({ folder }) => `There is something at ${folder} already, so no trial's repo is made there.`,
  ],
  [
    "a file is where the folder above it should be",
    (_real, folder) => (rmSync(path.dirname(folder), { recursive: true }), writeFileSync(path.dirname(folder), "A file"), {}),
    ({ folder }) => `Couldn't make a trial's repo in ${folder}: `,
  ],
  [
    "the folder above it can't be written",
    (_real, folder) => (chmodSync(path.dirname(folder), 0o500), {}),
    ({ folder }) => `Couldn't make a trial's repo in ${folder}: `,
    true,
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

/** The objects that are in the repo of `checkout`, to which a fetch would add some, or null when it is in no repo. */
const objectsOf = (checkout: string) => (works(checkout, "rev-parse", "--git-dir") ? git(checkout, "cat-file", "--batch-all-objects", "--batch-check") : null);

for (const [why, spoil, says, notForRoot] of REFUSED) {
  test(`when ${why}, hive makes no trial's repo, says so, fetches nothing and leaves nothing of its own`, { skip: notForRoot && AS_ROOT }, (t) => {
    const real = realRepo(t);
    const bench = path.join(real.root, "bench");
    fill(bench, "other");
    const folder = path.join(bench, "trial");
    const given: Given = { checkout: real.checkout, commit: real.b, folder, ...spoil(real, folder) };
    try {
      const state = () => ({ bench: heldAt(bench), objects: objectsOf(given.checkout) });
      const before = state();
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
      assert.deepEqual(state(), before);
    } finally {
      if (existsSync(bench)) chmodSync(bench, 0o700); // So that the test's folder can be removed.
    }
  });
}

test("when hive can't remove what it had made of a trial's repo either, it says so after why it couldn't make it", { skip: AS_ROOT }, (t) => {
  const { root, checkout, b } = realRepo(t);
  const folder = path.join(root, "trial");
  const stuck = path.join(folder, "stuck");
  // hive asks origin once the folder is there, so what answers for origin can put something in it that can't be removed.
  const script = path.join(root, "upload-pack.sh");
  writeFileSync(script, `#!/bin/sh\nmkdir -p "${stuck}/in"\nchmod 500 "${stuck}"\necho 'No such repo' >&2\nexit 128\n`, { mode: 0o755 });
  git(checkout, "config", "remote.origin.uploadpack", script);
  try {
    assert.throws(
      () => makeTrialRepo(checkout, b, folder),
      (error) => {
        assert.ok(error instanceof HiveError);
        assert.ok(error.message.startsWith("GitHub couldn't be asked for the repo's default branch: "), error.message);
        const left = `\nhive couldn't remove what it had made of it either, so remove ${folder} yourself: `;
        assert.ok(error.message.includes(left) && !error.message.endsWith(left), error.message);
        return true;
      },
    );
    assert.ok(existsSync(stuck), "it is still there, as hive says");
  } finally {
    if (existsSync(stuck)) chmodSync(stuck, 0o700); // So that the test's folder can be removed.
  }
});

const NOT_ONE = " doesn't hold a trial's repo, which has both origin.git and repo in it, so nothing is removed.";

/** Puts at `name` in `folder` a link to a folder of that name in `elsewhere`, which has a file in it. */
const linkTo = (folder: string, elsewhere: string, name: string) => (fill(elsewhere, name), symlinkSync(path.join(elsewhere, name), path.join(folder, name)));

/** Each row is a folder that hive refuses to remove as a trial's repo, and what makes it at `folder`, with a folder `elsewhere` to use that isn't there yet. */
const KEPT: [what: string, make: (folder: string, elsewhere: string) => void][] = [
  ["a folder that isn't there", () => {}],
  ["a folder with only origin.git", (folder) => fill(folder, "origin.git")],
  ["a folder with only repo", (folder) => fill(folder, "repo")],
  ["a folder whose origin.git is a file", (folder) => (fill(folder, "repo"), writeFileSync(path.join(folder, "origin.git"), "A file"))],
  ["a folder whose repo is a file", (folder) => (fill(folder, "origin.git"), writeFileSync(path.join(folder, "repo"), "A file"))],
  ["a folder whose origin.git is a link to a folder elsewhere", (folder, elsewhere) => (fill(folder, "repo"), linkTo(folder, elsewhere, "origin.git"))],
  ["a folder whose repo is a link to a folder elsewhere", (folder, elsewhere) => (fill(folder, "origin.git"), linkTo(folder, elsewhere, "repo"))],
  ["a file", (folder) => writeFileSync(folder, "A file")],
  ["a link to a trial's repo", (folder, elsewhere) => (fill(elsewhere, "origin.git", "repo"), symlinkSync(elsewhere, folder))],
];

for (const [what, make] of KEPT) {
  test(`hive removes nothing when it is given ${what}`, (t) => {
    const { root } = realRepo(t);
    const [folder, elsewhere] = [path.join(root, "trial"), path.join(root, "elsewhere")];
    make(folder, elsewhere);
    const state = () => [heldAt(folder), heldAt(elsewhere)];
    const before = state();
    assert.throws(() => removeTrialRepo(`${folder}/`), (error) => error instanceof HiveError && error.message === `${folder}${NOT_ONE}`);
    assert.deepEqual(state(), before);
  });
}

/** Makes a trial's repo in `folder`, and gives back the worktree of a card in it, beside its main folder. */
function trialIn(folder: string, { checkout, b }: Real): string {
  const { repo } = makeTrialRepo(checkout, b, folder);
  git(repo, "worktree", "add", "--quiet", "-b", "card/a-card", `${repo}-worktrees/a-card`);
  return `${repo}-worktrees/a-card`;
}

/** Makes `folder` as makeTrialRepo has it at first: empty, with the file beside it that says that a trial's repo is being made there. */
function begin(folder: string): void {
  writeFileSync(`${folder}.hive-making`, "");
  mkdirSync(folder);
}

/** Each row is what is hidden from a trial beside the real repo and its worktrees, as the test's name says it, what puts it in the folder that holds the trial's, `bench`, with a folder `elsewhere` to use, the folders of it that are hidden, and whether that is so for anyone but root. */
const BESIDE: [what: string, put: (bench: string, elsewhere: string) => void, hidden: (bench: string, elsewhere: string) => string[], notForRoot?: true][] = [
  ["and nothing more, with nothing else beside it", () => {}, () => []],
  ["and nothing more, when the real repo isn't there any more", (bench) => rmSync(path.join(path.dirname(bench), "repo"), { recursive: true }), () => []],
  ["and so are two other trials beside it, one of them still being made", (bench) => (fill(path.join(bench, "z"), "origin.git"), fill(path.join(bench, "a"), "origin.git", "repo")), (bench) => [path.join(bench, "a"), path.join(bench, "z")]],
  ["and so is another trial's folder beside it with nothing in it yet", (bench) => begin(path.join(bench, "a")), (bench) => [path.join(bench, "a")]],
  ["and so is another trial's folder with nothing in it yet that a link beside it leads to", (bench, elsewhere) => (begin(elsewhere), symlinkSync(elsewhere, path.join(bench, "a"))), (bench, elsewhere) => [path.join(bench, "a"), elsewhere]],
  ["but not an empty folder beside it that is no trial's", (bench) => mkdirSync(path.join(bench, "a")), () => []],
  ["and so is what is left beside it of two trials that couldn't all be removed", (bench) => (fill(path.join(bench, "a"), "repo"), fill(path.join(bench, "z"), "repo-worktrees")), (bench) => [path.join(bench, "a"), path.join(bench, "z")]],
  ["and so is another trial that a link beside it leads to", (bench, elsewhere) => (fill(elsewhere, "origin.git"), symlinkSync(elsewhere, path.join(bench, "a"))), (bench, elsewhere) => [path.join(bench, "a"), elsewhere]],
  ["but not a folder or a file beside it that is no trial's", (bench) => (fill(bench, "notes"), writeFileSync(path.join(bench, "notes.txt"), "Mine")), () => []],
  ["but not its own folder, though a link beside it leads there", (bench) => symlinkSync(path.join(bench, "trial"), path.join(bench, "a")), () => []],
  ["but not a link beside it that leads nowhere", (bench, elsewhere) => symlinkSync(elsewhere, path.join(bench, "a")), () => []],
  ["but not another trial's folder beside it that can't be opened, which no command could read either", (bench) => (fill(path.join(bench, "a"), "origin.git"), chmodSync(path.join(bench, "a"), 0o000)), () => [], true],
];

for (const [what, put, hidden, notForRoot] of BESIDE) {
  test(`the real repo and its worktrees are hidden from a trial, ${what}`, { skip: notForRoot && AS_ROOT }, (t) => {
    const real = realRepo(t);
    const [bench, elsewhere] = [path.join(real.root, "bench"), path.join(real.root, "elsewhere")];
    const folder = trialIn(path.join(bench, "trial"), real);
    try {
      put(bench, elsewhere);
      assert.deepEqual(hiddenFrom(folder, real.checkout), [real.checkout, `${real.checkout}-worktrees`, ...hidden(bench, elsewhere)]);
    } finally {
      for (const name of notForRoot ? ["a"] : []) chmodSync(path.join(bench, name), 0o700); // So that the test's folder can be removed.
    }
  });
}

test("another trial's folder is hidden from a trial while hive is making it and it is still empty, and nothing but that folder is left beside the trial then", (t) => {
  const real = realRepo(t);
  const { root, checkout, b } = real;
  const [first, second] = [path.join(root, "bench/first"), path.join(root, "bench/second")];
  const folder = trialIn(first, real);
  // hive asks origin once the folder is there, so what answers for origin sees it as a session that starts right then does.
  const seen = path.join(root, "seen.json");
  const look = path.join(root, "look.mjs");
  const module = pathToFileURL(path.join(import.meta.dirname, "../../src/bench/trial-repo.ts")).href;
  writeFileSync(look, `import { readdirSync, writeFileSync } from "node:fs";\nimport { hiddenFrom } from ${JSON.stringify(module)};\nwriteFileSync(${JSON.stringify(seen)}, JSON.stringify({ hidden: hiddenFrom(${JSON.stringify(folder)}, ${JSON.stringify(checkout)}), holds: readdirSync(${JSON.stringify(second)}) }));\n`);
  const script = path.join(root, "upload-pack.sh");
  writeFileSync(script, `#!/bin/sh\n"${process.execPath}" "${look}" >&2 || exit 1\nexec git-upload-pack "$@"\n`, { mode: 0o755 });
  git(checkout, "config", "remote.origin.uploadpack", script);
  makeTrialRepo(checkout, b, second);
  assert.deepEqual(JSON.parse(readFileSync(seen, "utf8")), { hidden: [checkout, `${checkout}-worktrees`, second], holds: [] });
  assert.deepEqual(readdirSync(path.dirname(second)).sort(), ["first", "second"]);
});

/** Makes a link `linked` beside the real repo's main folder that leads to it, and gives back the link's path. */
function linkedTo(checkout: string): string {
  const linked = path.join(path.dirname(checkout), "linked");
  symlinkSync(checkout, linked);
  return linked;
}

/** Makes the folder with the real repo's worktrees a link to a folder `moved` beside it, and gives back the path of the real repo's main folder. */
function withMovedWorktrees(checkout: string): string {
  const moved = path.join(path.dirname(checkout), "moved");
  mkdirSync(moved);
  symlinkSync(moved, `${checkout}-worktrees`);
  return checkout;
}

test("when a link leads to the real repo, or to the folder with its worktrees, both are hidden where they are too, and each once", (t) => {
  const real = realRepo(t);
  const [linked, moved] = [linkedTo(withMovedWorktrees(real.checkout)), path.join(real.root, "moved")];
  assert.deepEqual(hiddenFrom(trialIn(path.join(real.root, "bench/trial"), real), linked), [linked, real.checkout, `${linked}-worktrees`, `${real.checkout}-worktrees`, moved]);
});

/** Each row is how ~/hive-bench is reached, and what sets it so, given an empty folder, and gives back where it then really is, as git gives a worktree. */
const REACHED: [how: string, set: (t: TestContext, box: string) => string][] = [
  ["by its own path", (t, box) => (setEnv(t, "HOME", box), path.join(box, "hive-bench"))],
  ["by a link at ~/hive-bench", (t, box) => (setEnv(t, "HOME", path.join(box, "home")), mkdirSync(path.join(box, "home")), linkTo(path.join(box, "home"), path.join(box, "moved"), "hive-bench"), path.join(box, "moved/hive-bench"))],
  ["by a home folder that is a link", (t, box) => (setEnv(t, "HOME", path.join(box, "home")), linkTo(box, path.join(box, "moved"), "home"), path.join(box, "moved/home/hive-bench"))],
];

for (const [how, set] of REACHED) {
  test(`hive tells which trial a worktree is of by where the worktree really is, when ~/hive-bench is reached ${how}`, (t) => {
    const box = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
    t.after(() => rmSync(box, { recursive: true }));
    const benches = set(t, box);
    const trial = path.join(benches, "20261224T041500Z-try-it/one-as-is-1");
    mkdirSync(trial, { recursive: true });
    assert.deepEqual(trialAt(path.join(trial, "repo-worktrees/a-card")), { id: "20261224T041500Z-try-it", name: "one-as-is-1" });
    assert.equal(trialAt(path.join(box, "repo-worktrees/a-card")), null, "a card's own worktree is in no trial");
  });
}

/** What hive says of a trial in `trial` that is in the folder `holder`, one of those to hide. */
const heldIn = (holder: string, trial: string) => `hive can't keep ${holder} from the agents of the trial in ${trial}, which is in it. Make the trial's repo somewhere else.`;

/** Each row is why hive can't say what is hidden from a trial, where the trial is, by the real repo's main folder, what hive says, what makes a link and gives the real repo's path as hive is told it, where there is a link, and the mode of the folder that holds the trial's, where that is shut. */
const NOT_HIDDEN: [why: string, at: (checkout: string) => string, says: (checkout: string, trial: string) => string, given?: (checkout: string) => string, mode?: number][] = [
  ["the folder that holds the trials can't be listed", (checkout) => path.join(path.dirname(checkout), "bench/trial"), (_checkout, trial) => `hive can't read which trials are in ${path.dirname(trial)}: `, undefined, 0o300],
  ["the trial is in the real repo", (checkout) => path.join(checkout, "bench/trial"), heldIn],
  ["the trial is in the real repo, which is given by a link", (checkout) => path.join(checkout, "bench/trial"), heldIn, linkedTo],
  ["the trial is among the real repo's worktrees", (checkout) => `${checkout}-worktrees/trial`, (checkout, trial) => heldIn(`${checkout}-worktrees`, trial)],
  ["the trial is among the worktrees of a real repo that is given by a link", (checkout) => `${checkout}-worktrees/trial`, (checkout, trial) => heldIn(`${checkout}-worktrees`, trial), linkedTo],
  ["the trial is where the folder with the real repo's worktrees leads as a link", (checkout) => path.join(path.dirname(checkout), "moved/trial"), (_checkout, trial) => heldIn(path.dirname(trial), trial), withMovedWorktrees],
];

for (const [why, at, says, given = (checkout: string) => checkout, mode = 0o700] of NOT_HIDDEN) {
  test(`hive says so, and hides nothing, when ${why}`, { skip: mode !== 0o700 && AS_ROOT }, (t) => {
    const real = realRepo(t);
    const told = given(real.checkout);
    const trial = at(real.checkout);
    const folder = trialIn(trial, real);
    const said = says(real.checkout, trial);
    chmodSync(path.dirname(trial), mode);
    try {
      assert.throws(() => hiddenFrom(folder, told), (error) => error instanceof HiveError && (said.endsWith(": ") ? error.message.startsWith(said) && error.message.length > said.length : error.message === said));
    } finally {
      chmodSync(path.dirname(trial), 0o700); // So that the test's folder can be removed.
    }
  });
}

/** Each row is a trial's repo that hive can't remove, and which folder of it, with which mode, keeps it from that. */
const STUCK: [what: string, shut: string, mode: number][] = [
  ["can't be opened", ".", 0o000],
  ["has a repo that can't be written", "repo", 0o500],
];

for (const [what, shut, mode] of STUCK) {
  test(`hive says why when it can't remove a trial's repo that ${what}`, { skip: AS_ROOT }, (t) => {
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
