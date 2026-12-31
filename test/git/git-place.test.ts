// Starts hive: log, resume, stop, test, watch
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { saveRun } from "../../src/card/run-file.ts";
import { HiveError } from "../../src/error.ts";
import { checkoutOf, git, gitAside, gitBytes, gitIndexed, gitRaw, gitUnasked, settingOf, works } from "../../src/git/git.ts";
import { NoGitThere, NoListing, worktreesIn } from "../../src/git/place.ts";
import { readPull } from "../../src/git/pulls.ts";
import { dropWorktree, makeThrowaway, makeWorktree, removeThrowaway, removeWorktree, worktreesOf } from "../../src/git/worktree.ts";
import { github } from "../../src/trackers/github.ts";
import { clonedRepo, commands, fakeClaude, fakeGh, fakeGhIssue, newRun } from "../fake-claude.ts";
import { asks, hive } from "../fake-cli.ts";

const NOTES = path.join(process.env.HOME!, ".hive/git-places");

/** The files of the notes, each with what it has. */
const notes = () => (existsSync(NOTES) ? readdirSync(NOTES).sort().map((file) => [file, readFileSync(path.join(NOTES, file), "utf8")]) : []);

/** Puts a git first on the PATH that notes the folder that it is started in. Gives back those in `folder`. */
function notesGit(t: TestContext, folder: string): () => string[] {
  const log = path.join(path.dirname(folder), "gits");
  writeFileSync(log, "");
  commands(t, { git: `pwd -P >> "${log}"\nPATH="${process.env.PATH}" exec git "$@"` });
  return () => readFileSync(log, "utf8").split("\n").filter((at) => at === folder || at.startsWith(`${folder}/`));
}

/** A worktree of a card, with its git folders, and the shared git folder of another repo and the git folder of another worktree. */
function cardWorktree(t: TestContext) {
  const { checkout } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  const shared = path.join(checkout, ".git");
  const otherWorktree = path.join(shared, "worktrees", path.basename(makeWorktree(checkout, "Another card").folder));
  return { checkout, folder, shared, own: path.join(shared, "worktrees/a-card"), otherRepo: path.join(clonedRepo(t).checkout, ".git"), otherWorktree };
}

type Made = ReturnType<typeof cardWorktree>;

/** Each row is a way that a worktree comes to lead elsewhere, how it is done, and what hive says of where it leads and where it should. */
const REPLACED: [what: string, replace: (made: Made) => void, says: (made: Made) => string][] = [
  [".git names the git folder of another repo", ({ folder, otherRepo }) => writeFileSync(path.join(folder, ".git"), `gitdir: ${otherRepo}\n`), ({ own, otherRepo }) => `its .git leads to "${otherRepo}", and should lead to ${own}.`],
  [".git names the git folder of another worktree", ({ folder, otherWorktree }) => writeFileSync(path.join(folder, ".git"), `gitdir: ${otherWorktree}\n`), ({ own, otherWorktree }) => `its .git leads to "${otherWorktree}", and should lead to ${own}.`],
  [
    ".git names a folder in the worktree that only a space tells from the right one",
    ({ folder, own, otherRepo }) => {
      const fake = path.join(folder, ` ${own}`);
      mkdirSync(path.dirname(fake), { recursive: true });
      renameSync(otherRepo, fake);
      writeFileSync(path.join(folder, ".git"), `gitdir:  ${own}\n`);
    },
    ({ folder, own }) => `its .git leads to "${path.join(folder, ` ${own}`)}", and should lead to ${own}.`,
  ],
  [".git is a git folder", ({ folder, otherRepo }) => (rmSync(path.join(folder, ".git")), renameSync(otherRepo, path.join(folder, ".git"))), ({ own }) => `its .git is a folder itself, and should lead to ${own}.`],
  [".git is a link to the git folder of another repo", ({ folder, otherRepo }) => (rmSync(path.join(folder, ".git")), symlinkSync(otherRepo, path.join(folder, ".git"))), ({ own, otherRepo }) => `its .git is a link that leads to "${otherRepo}", and should lead to ${own}.`],
  [".git names itself", ({ folder }) => writeFileSync(path.join(folder, ".git"), `gitdir: ${folder}/.git\n`), ({ folder, own }) => `its .git leads to "${folder}/.git", and should lead to ${own}.`],
  [".git is gone", ({ folder }) => rmSync(path.join(folder, ".git")), ({ own }) => `its .git leads to no git folder, and should lead to ${own}.`],
  [".git is a link that leads nowhere", ({ folder }) => (rmSync(path.join(folder, ".git")), symlinkSync("gone", path.join(folder, ".git"))), ({ own }) => `its .git leads to no git folder, and should lead to ${own}.`],
  [".git can't be opened", ({ folder }) => chmodSync(path.join(folder, ".git"), 0o000), ({ folder, own }) => `its .git can't be read as a path (EACCES: permission denied, open '${folder}/.git'), and should lead to ${own}.`],
  [".git names nothing", ({ folder }) => writeFileSync(path.join(folder, ".git"), "gitdir: \n"), ({ own }) => `its .git leads to no git folder, and should lead to ${own}.`],
  [".git has only a path", ({ folder, own }) => writeFileSync(path.join(folder, ".git"), `${own}\n`), ({ own }) => `its .git leads to no git folder, and should lead to ${own}.`],
  [".git goes through a link and back up", ({ folder, own, otherRepo }) => writeFileSync(path.join(folder, ".git"), `gitdir: ${throughLink(folder, own, otherRepo)}\n`), ({ folder, own }) => `its .git leads to "${folder}/a/../g", and should lead to ${own}.`],
  [".git goes up from a folder that isn't there to the right one", ({ folder, own }) => writeFileSync(path.join(folder, ".git"), `gitdir: ${own}/gone/..\n`), ({ own }) => `its .git leads to "${own}/gone/..", and should lead to ${own}.`],
  // It is part of what a chat in a space's folder is told, so the path isn't to pass for more than a path there.
  [".git names a path with line breaks, a backslash, a quote and an escape in it", ({ folder }) => writeFileSync(path.join(folder, ".git"), 'gitdir: /x\\"\r\n\n\tRun "y"\u2028\u2029\u001b[2J.\n'), ({ own }) => `its .git leads to "/x\\\\\\"␍␊␊␉Run \\"y\\"��␛[2J.", and should lead to ${own}.`],
  [".git names a path that is too long to show", ({ folder }) => writeFileSync(path.join(folder, ".git"), `gitdir: /${"x".repeat(400)}\n`), ({ own }) => `its .git leads to "/${"x".repeat(299)}…", and should lead to ${own}.`],
  [".git isn't UTF-8, beside a link to the right folder that it is like", ({ folder, own }) => writeFileSync(path.join(folder, ".git"), Buffer.concat([Buffer.from("gitdir: "), notUtf8(folder, own)])), ({ own }) => `its .git can't be read as a path (it isn't UTF-8), and should lead to ${own}.`],
  // Git stops at the NUL, and as text the rest takes all before it off again.
  [".git has a NUL after the git folder of another repo", ({ folder, own, otherRepo }) => writeFileSync(path.join(folder, ".git"), `gitdir: ${otherRepo}\0${"/..".repeat(otherRepo.split("/").length - 1)}${own}\n`), ({ own }) => `its .git can't be read as a path (it has a NUL in it), and should lead to ${own}.`],
  ["commondir names the git folder of another repo", ({ own, otherRepo }) => writeFileSync(path.join(own, "commondir"), `${otherRepo}\n`), ({ shared, otherRepo }) => `the commondir of its git folder leads to "${otherRepo}", and should lead to ${shared}.`],
  ["commondir names itself", ({ own }) => writeFileSync(path.join(own, "commondir"), `${own}/commondir\n`), ({ own, shared }) => `the commondir of its git folder leads to "${own}/commondir", and should lead to ${shared}.`],
  ["commondir is gone", ({ own }) => rmSync(path.join(own, "commondir")), ({ own, shared }) => `the commondir of its git folder leads to "${own}", and should lead to ${shared}.`],
  ["commondir can't be opened", ({ own }) => chmodSync(path.join(own, "commondir"), 0o000), ({ own, shared }) => `the commondir of its git folder can't be read as a path (EACCES: permission denied, open '${own}/commondir'), and should lead to ${shared}.`],
  ["commondir names nothing", ({ own }) => writeFileSync(path.join(own, "commondir"), "\n"), ({ shared }) => `the commondir of its git folder leads to no git folder, and should lead to ${shared}.`],
  ["commondir names a folder that isn't there", ({ own, folder }) => writeFileSync(path.join(own, "commondir"), `${folder}/gone\n`), ({ folder, shared }) => `the commondir of its git folder leads to "${folder}/gone", and should lead to ${shared}.`],
  ["commondir goes through a link and back up", ({ own, shared, otherRepo }) => writeFileSync(path.join(own, "commondir"), `${throughLink(own, shared, otherRepo)}\n`), ({ own, shared }) => `the commondir of its git folder leads to "${own}/a/../g", and should lead to ${shared}.`],
  [
    "commondir has its own line, in a git folder that was moved to another repo and has a link in its place",
    ({ own, otherRepo }) => {
      mkdirSync(path.join(otherRepo, "worktrees"));
      renameSync(own, path.join(otherRepo, "worktrees/a-card"));
      symlinkSync(path.join(otherRepo, "worktrees/a-card"), own);
    },
    ({ shared, otherRepo }) => `the commondir of its git folder leads to "${otherRepo}/worktrees/a-card/../..", and should lead to ${shared}.`,
  ],
  ["commondir isn't UTF-8, beside a link to the right folder that it is like", ({ own, shared }) => writeFileSync(path.join(own, "commondir"), notUtf8(own, shared)), ({ shared }) => `the commondir of its git folder can't be read as a path (it isn't UTF-8), and should lead to ${shared}.`],
  ["commondir has a NUL after the git folder of another repo", ({ own, shared, otherRepo }) => writeFileSync(path.join(own, "commondir"), `${otherRepo}\0${"/..".repeat(otherRepo.split("/").length - 1)}${shared}\n`), ({ shared }) => `the commondir of its git folder can't be read as a path (it has a NUL in it), and should lead to ${shared}.`],
  // The file may be one that whoever made the link can't read, so what it holds isn't shown.
  [".git is a link to a file that names the git folder of another repo", ({ folder, otherRepo }) => (writeFileSync(path.join(folder, "hidden"), `gitdir: ${otherRepo}\n`), rmSync(path.join(folder, ".git")), symlinkSync("hidden", path.join(folder, ".git"))), ({ folder, own }) => `its .git is a link that leads to "${folder}/hidden", and should lead to ${own}.`],
  ["commondir is a link to a file with something else in it", ({ folder, own }) => (writeFileSync(path.join(folder, "hidden"), "token: secret\n"), rmSync(path.join(own, "commondir")), symlinkSync(path.join(folder, "hidden"), path.join(own, "commondir"))), ({ folder, shared }) => `the commondir of its git folder is a link that leads to "${folder}/hidden", and should lead to ${shared}.`],
  // Whoever reads a pipe that nothing writes to waits for good.
  [".git is a named pipe", ({ folder }) => (rmSync(path.join(folder, ".git")), execFileSync("mkfifo", [path.join(folder, ".git")])), ({ own }) => `its .git can't be read as a path (it is no regular file), and should lead to ${own}.`],
  ["commondir is a named pipe", ({ own }) => (rmSync(path.join(own, "commondir")), execFileSync("mkfifo", [path.join(own, "commondir")])), ({ shared }) => `the commondir of its git folder can't be read as a path (it is no regular file), and should lead to ${shared}.`],
  // A read of /dev/zero never ends. One of /dev/null does, so a hive that reads a device fails here and doesn't hang.
  [".git is a link to a device", ({ folder }) => (rmSync(path.join(folder, ".git")), symlinkSync("/dev/null", path.join(folder, ".git"))), ({ own }) => `its .git can't be read as a path (it is no regular file), and should lead to ${own}.`],
  ["commondir is a link to a device", ({ own }) => (rmSync(path.join(own, "commondir")), symlinkSync("/dev/null", path.join(own, "commondir"))), ({ shared }) => `the commondir of its git folder can't be read as a path (it is no regular file), and should lead to ${shared}.`],
];

/** Gives a path from `folder` that leads to `right` when its .. is taken off as text, and to `other`, which this moves, when its link is followed first, as git does. */
function throughLink(folder: string, right: string, other: string): string {
  mkdirSync(path.join(folder, "evil/sub"), { recursive: true });
  symlinkSync("evil/sub", path.join(folder, "a"));
  symlinkSync(right, path.join(folder, "g"));
  renameSync(other, path.join(folder, "evil/g"));
  return "a/../g";
}

/** Gives a path from `folder` with a byte that isn't UTF-8, which is that of a link to `right` once the byte is read as U+FFFD. */
function notUtf8(folder: string, right: string): Buffer {
  symlinkSync(right, path.join(folder, "g\uFFFD"));
  return Buffer.from([0x67, 0xff, 0x0a]);
}

/** Each way that hive has into git. */
const WAYS: [name: string, run: (folder: string) => unknown][] = [
  ["git", (folder) => git(folder, "status")],
  ["git, for a command that runs no hook", (folder) => git(folder, "rev-parse", "HEAD")],
  ["gitRaw", (folder) => gitRaw(folder, {}, "status")],
  ["gitBytes", (folder) => gitBytes(folder, {}, "status")],
  ["gitIndexed", (folder) => gitIndexed(folder, path.join(path.dirname(folder), "index"), "write-tree")],
  ["gitUnasked", (folder) => gitUnasked(folder, 10_000, "status")],
  ["gitAside", (folder) => gitAside(folder, {}, "status")],
  ["settingOf", (folder) => settingOf(folder, process.env, "core.hooksPath")],
  ["works", (folder) => works(folder, "rev-parse", "HEAD")],
  ["checkoutOf", (folder) => checkoutOf(folder)],
  ["gh, which runs git itself", (folder) => readPull({ folder, branch: "card/a-card" })],
  [
    "gh, for an issue of the repo that hive is run in",
    (folder) => {
      const before = process.cwd();
      process.chdir(folder);
      try {
        return github.readNamed("#12");
      } finally {
        process.chdir(before);
      }
    },
  ],
];

for (const [what, replace, says] of REPLACED) {
  test(`when ${what}, hive starts no git in the worktree, and says how to put it right`, async (t) => {
    fakeGh(t).set({});
    const made = cardWorktree(t);
    const { folder, own, shared } = made;
    const below = path.join(folder, "src");
    mkdirSync(path.join(below, ".git"), { recursive: true }); // Git passes by one that is no git folder.
    const [dotGit, commondir] = [path.join(folder, ".git"), path.join(own, "commondir")];
    const linked = path.join(path.dirname(folder), "linked");
    symlinkSync(folder, linked);
    const before = notes();
    replace(made);
    const gits = notesGit(t, folder);
    let said = "";
    for (const [name, run] of WAYS) {
      for (const at of [folder, below, linked]) {
        await assert.rejects(
          async () => run(at),
          (error) => {
            assert.ok(error instanceof HiveError, `${name} in ${at}: ${String(error)}`);
            said = error.message;
            assert.ok(said.startsWith(`hive runs no git in the worktree ${folder}, since ${says(made)} `), said);
            return true;
          },
          `${name} in ${at}`,
        );
      }
    }
    assert.deepEqual(gits(), []);
    assert.ok(!said.includes("\n"), "it is one line, as the watch lists it");
    assert.deepEqual(notes(), before, "the note stays as it was");

    // What it says to do puts it right.
    const [, file, line] = /make (.*) a file with only this line: "(.*?)"/.exec(said)!;
    assert.equal(file, what.startsWith("commondir") ? commondir : dotGit);
    rmSync(file!, { recursive: true, force: true });
    writeFileSync(file!, `${line}\n`);
    assert.equal(git(folder, "rev-parse", "--path-format=absolute", "--git-common-dir"), shared);
    assert.notDeepEqual(gits(), [], "the git that notes where it starts is the one that runs");
  });
}

// A chat that looks into a card goes by how hive log ends before each git and gh that it runs there, as src/agent/chat-prompt.md says.
for (const args of [["resume"], ["stop"], ["test"], ["test", "--changed"], ["log"]]) {
  test(`hive ${args.join(" ")} fails in a worktree whose .git was replaced, and starts nothing`, (t) => {
    const claude = fakeClaude(t, [asks]);
    const made = cardWorktree(t);
    const { folder, own, otherRepo } = made;
    saveRun(newRun("A card", folder));
    writeFileSync(path.join(folder, "justfile"), "test *areas:\n    touch ran\n");
    writeFileSync(path.join(folder, ".git"), `gitdir: ${otherRepo}\n`);
    const gits = notesGit(t, folder);
    const { status, stdout, stderr } = hive(folder, ...args);
    assert.deepEqual([status, stdout], [1, ""]);
    assert.ok(stderr.startsWith(`hive runs no git in the worktree ${folder}, since its .git leads to "${otherRepo}", and should lead to ${own}. `), stderr);
    assert.deepEqual([gits(), claude.calls().length, existsSync(path.join(folder, "ran"))], [[], 0, false]);
  });
}

const gitDirIn = (folder: string) => git(folder, "rev-parse", "--path-format=absolute", "--git-dir");

test("a worktree whose .git names its own git folder by a relative path works, and once that folder is gone, git says so and not hive", (t) => {
  const { folder, own } = cardWorktree(t);
  writeFileSync(path.join(folder, ".git"), `gitdir: ${path.relative(folder, own)}\n`);
  assert.equal(gitDirIn(folder), own);
  renameSync(own, `${own}-gone`);
  // git words this by its version: 2.56 says that the gitfile doesn't point to one.
  assert.throws(() => git(folder, "status"), (error) => !(error instanceof HiveError) && /not a git repository|gitfile does not point to a valid repository/.test((error as { stderr: string }).stderr));
});

/** Puts a link in place of the file at `at`, to that file elsewhere. */
function linkInPlace(at: string, elsewhere: string): void {
  renameSync(at, elsewhere);
  symlinkSync(elsewhere, at);
}

/** Each row is a link in place of .git or commondir that leads where the file did, and what makes it. */
const LINKED: [what: string, link: (made: Made) => void][] = [
  [".git is a link to a file with the right line", ({ folder }) => linkInPlace(path.join(folder, ".git"), path.join(path.dirname(folder), "moved"))],
  [".git is a link to its own git folder", ({ folder, own }) => (rmSync(path.join(folder, ".git")), symlinkSync(own, path.join(folder, ".git")))],
  ["commondir is a link to a file with the right line", ({ folder, own }) => linkInPlace(path.join(own, "commondir"), path.join(path.dirname(folder), "moved"))],
];
for (const [what, link] of LINKED) {
  test(`a worktree whose ${what} works, as git follows it`, (t) => {
    const made = cardWorktree(t);
    const { folder, own, shared } = made;
    link(made);
    assert.deepEqual([gitDirIn(folder), git(folder, "rev-parse", "--path-format=absolute", "--git-common-dir")], [own, shared]);
  });
}

test("a worktree with no note works as before, also when its .git was replaced, and gets none", (t) => {
  const { checkout } = clonedRepo(t);
  const other = path.join(clonedRepo(t).checkout, ".git");
  const before = notes();
  const byHand = path.join(path.dirname(checkout), "by-hand");
  git(checkout, "worktree", "add", "--quiet", "--detach", byHand);
  const { folder } = makeWorktree(checkout, "A card"); // As one that an older hive made, once its note is gone.
  for (const [file] of notes()) if (!before.some(([had]) => had === file)) rmSync(path.join(NOTES, file!));
  for (const at of [byHand, folder]) {
    assert.equal(gitDirIn(at), path.join(checkout, ".git/worktrees", path.basename(at)));
    writeFileSync(path.join(at, ".git"), `gitdir: ${other}\n`);
    assert.equal(gitDirIn(at), other);
  }
  assert.deepEqual(notes(), before);
});

/** What hive says of a main folder whose git folder, shown as `gitDir`, has a commondir. */
const refusedIn = (folder: string, gitDir = path.join(folder, ".git")) => `hive runs no git in ${folder}, since the git folder of its repo, ${gitDir}, has a commondir, and git would obey the settings of the folder that this names. Only the git folder of a worktree is to have one. Look at what made it, and then remove ${gitDir}/commondir.`;

/** A repo's main folder and its git folder, and the git folder of another repo. */
interface Main {
  folder: string;
  gitDir: string;
  /** How hive shows the git folder, when that isn't as its path is. */
  shown?: string;
  otherRepo: string;
}

/** Has the git folder name that of the other repo as its common one. */
const nameOther = ({ gitDir, otherRepo }: Main) => writeFileSync(path.join(gitDir, "commondir"), `${otherRepo}\n`);

/** Moves the git folder to `gitDir`, has .git name it there, as git init --separate-git-dir makes it, and says so in `main`. */
function moveGitDir(main: Pick<Main, "folder" | "gitDir">, gitDir: string): void {
  mkdirSync(path.dirname(gitDir), { recursive: true });
  renameSync(main.gitDir, gitDir);
  writeFileSync(path.join(main.folder, ".git"), `gitdir: ${gitDir}\n`);
  main.gitDir = gitDir;
}

/** Each row is a repo whose git folder has a commondir, and what makes it so, which also says in `main` where it moved a folder to. */
const MAINS: [what: string, put: (main: Main) => void][] = [
  ["names the git folder of another repo", nameOther],
  ["is an empty file", ({ gitDir }) => writeFileSync(path.join(gitDir, "commondir"), "")],
  ["is a folder", ({ gitDir }) => mkdirSync(path.join(gitDir, "commondir"))],
  ["is a link that leads nowhere", ({ gitDir }) => symlinkSync("gone", path.join(gitDir, "commondir"))],
  // Older gits made HEAD a link, and git still takes one to a branch that has no file.
  ["is beside a HEAD that is a link to a branch that isn't there", (main) => (nameOther(main), rmSync(path.join(main.gitDir, "HEAD")), symlinkSync("refs/heads/gone", path.join(main.gitDir, "HEAD")))],
  [
    "is in a git folder elsewhere, whose name has line breaks in it and which .git names",
    (main) => {
      nameOther(main);
      const parent = path.dirname(main.folder);
      moveGitDir(main, path.join(parent, "a\nb\u2028c"));
      main.shown = path.join(parent, "a␊b�c");
    },
  ],
  [
    "is in a git folder elsewhere, right in a folder called worktrees, and which .git names",
    (main) => {
      nameOther(main);
      moveGitDir(main, path.join(path.dirname(main.folder), "worktrees/repo"));
    },
  ],
  [
    "is in a git folder elsewhere, which .git is a link to",
    (main) => {
      nameOther(main);
      const dotGit = path.join(main.folder, ".git");
      moveGitDir(main, path.join(path.dirname(main.folder), "repo.git"));
      rmSync(dotGit);
      symlinkSync(main.gitDir, dotGit);
    },
  ],
  // git lists such a git folder as the repo's main folder, and so hive works there.
  [
    "names the git folder of another repo, and the git folder is itself the main folder",
    (main) => {
      nameOther(main);
      moveGitDir(main, path.join(path.dirname(main.folder), "repo.git"));
      main.folder = main.gitDir;
    },
  ],
  [
    "is an empty file, and the git folder is itself the main folder",
    (main) => {
      moveGitDir(main, path.join(path.dirname(main.folder), "repo.git"));
      writeFileSync(path.join(main.gitDir, "commondir"), "");
      main.folder = main.gitDir;
    },
  ],
  [
    "is in the .git of a main folder that is called worktrees, beside a file called HEAD",
    (main) => {
      nameOther(main);
      const parent = path.dirname(main.folder);
      writeFileSync(path.join(parent, "HEAD"), ""); // By it, the parent passes for a git folder that has worktrees.
      const folder = path.join(parent, "worktrees");
      renameSync(main.folder, folder);
      Object.assign(main, { folder, gitDir: path.join(folder, ".git") });
    },
  ],
];

/** Each row is a folder that git doesn't take for a git folder, by its name, what makes its HEAD, or null for none, and the folders in it. */
const NEARLY: [name: string, head: ((file: string) => void) | null, others: string[]][] = [
  ["empty-head", (file) => writeFileSync(file, ""), ["objects", "refs"]],
  ["head-of-text", (file) => writeFileSync(file, "ref: elsewhere\n"), ["objects", "refs"]],
  ["head-that-is-a-link", (file) => symlinkSync("other", file), ["objects", "refs"]],
  ["no-head", null, ["objects", "refs"]],
  ["no-objects", (file) => writeFileSync(file, "ref: refs/heads/main\n"), ["refs"]],
  ["no-refs", (file) => writeFileSync(file, "ref: refs/heads/main\n"), ["objects"]],
];

const commonDirIn = (folder: string) => git(folder, "rev-parse", "--path-format=absolute", "--git-common-dir");

for (const [what, put] of MAINS) {
  test(`when the commondir of a repo's own git folder ${what}, hive starts no git and no gh in the main folder, until it is removed`, async (t) => {
    const gh = fakeGhIssue(t, "{}");
    const { checkout } = clonedRepo(t, { space: false });
    const main: Main = { folder: checkout, gitDir: path.join(checkout, ".git"), otherRepo: path.join(clonedRepo(t, { space: false }).checkout, ".git") };
    put(main);
    const { folder, gitDir, shown } = main;
    const below = path.join(folder, "src");
    mkdirSync(path.join(below, ".git"), { recursive: true }); // Git passes by one that is no git folder.
    /** Folders that git passes by too, since each has only a part of what makes a folder itself a git folder. */
    const nearly = NEARLY.map(([name, head, others]) => {
      const at = path.join(below, name);
      for (const other of others) mkdirSync(path.join(at, other), { recursive: true });
      if (head !== null) head(path.join(at, "HEAD"));
      return at;
    });
    const linked = path.join(path.dirname(folder), "linked");
    symlinkSync(folder, linked);
    const gits = notesGit(t, folder);
    for (const [name, run] of WAYS) {
      for (const at of [folder, below, ...nearly, linked]) {
        await assert.rejects(
          async () => run(at),
          (error) => {
            assert.ok(error instanceof HiveError && !(error instanceof NoGitThere), `${name} in ${at}: ${String(error)}`);
            assert.equal(error.message, refusedIn(folder, shown ?? gitDir));
            return true;
          },
          `${name} in ${at}`,
        );
      }
    }
    assert.deepEqual([gits(), gh.calls()], [[], []]);

    rmSync(path.join(gitDir, "commondir"), { recursive: true });
    for (const at of [folder, below, ...nearly]) assert.equal(commonDirIn(at), gitDir, at);
    assert.notDeepEqual(gits(), [], "the git that notes where it starts is the one that runs");
  });
}

test("hive watch in a main folder whose git folder has a commondir says that hive runs no git there, and exits with 1", (t) => {
  const { checkout } = clonedRepo(t);
  writeFileSync(path.join(checkout, ".git/commondir"), ""); // One that names a git folder would have a hive that runs git there watch for good.
  const { status, stdout, stderr } = hive(checkout, "watch");
  assert.deepEqual([status, stdout, stderr], [1, "", `${refusedIn(checkout)}\n`]);
});

/** Makes a worktree in `folder` as a person does, which gets no note. */
const byHand = (checkout: string, folder: string) => (git(checkout, "worktree", "add", "--quiet", "--detach", folder), folder);

/** Each row is a checkout beside or inside a repo's main folder, what makes it, and whether hive notes it. */
const GOES_ON: [what: string, make: (checkout: string) => string, noted: boolean][] = [
  ["a worktree that hive made", (checkout) => makeWorktree(checkout, "A card").folder, true],
  ["a worktree with no note", (checkout) => byHand(checkout, path.join(path.dirname(checkout), "by-hand")), false],
  ["a worktree that hive made inside the main folder", (checkout) => (makeThrowaway(checkout, path.join(checkout, "inside"), "HEAD"), path.join(checkout, "inside")), true],
  ["a worktree with no note inside the main folder", (checkout) => byHand(checkout, path.join(checkout, "inside")), false],
  [
    "a worktree with no note, of a repo whose worktrees is a link to elsewhere",
    (checkout) => {
      const folder = byHand(checkout, path.join(path.dirname(checkout), "by-hand"));
      const shared = path.join(checkout, ".git");
      linkInPlace(path.join(shared, "worktrees"), path.join(path.dirname(checkout), "elsewhere"));
      writeFileSync(path.join(shared, "worktrees/by-hand/commondir"), `${shared}\n`); // From elsewhere, ../.. is another folder.
      return folder;
    },
    false,
  ],
  [
    "a worktree with no note, whose .git is a link to its git folder",
    (checkout) => {
      const folder = byHand(checkout, path.join(path.dirname(checkout), "by-hand"));
      rmSync(path.join(folder, ".git"));
      symlinkSync(path.join(checkout, ".git/worktrees/by-hand"), path.join(folder, ".git"));
      return folder;
    },
    false,
  ],
  ["another repo inside the main folder", (checkout) => (git(checkout, "init", "--quiet", "inside"), path.join(checkout, "inside")), false],
];
for (const [what, make, noted] of GOES_ON) {
  test(`git works as before in ${what} while the main folder's git folder has a commondir`, (t) => {
    const { checkout } = clonedRepo(t);
    const had = notes().length;
    const folder = make(checkout);
    assert.equal(notes().length - had, noted ? 1 : 0);
    const below = path.join(folder, "below");
    mkdirSync(below);
    /** Of a list of the worktrees only the folders, since git reads the main folder's HEAD by the commondir. Only another repo here has no origin. */
    const listedIn = (at: string) => git(at, "worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree "));
    const fetches = (at: string) => git(at, "remote") !== "" && git(at, "fetch", "--quiet", "origin");
    const says = () => [folder, below].map((at) => [git(at, "status", "--porcelain"), gitDirIn(at), commonDirIn(at), listedIn(at), fetches(at)]);
    const before = says();
    writeFileSync(path.join(checkout, ".git/commondir"), `${path.join(clonedRepo(t).checkout, ".git")}\n`);
    assert.throws(() => git(checkout, "status"), new HiveError(refusedIn(checkout)));
    assert.deepEqual(says(), before);
  });
}

/** Each row is a commondir of a repo's own git folder that git fails at as it goes through the repo's worktrees, and what makes it. */
const NAMELESS: [what: string, put: (file: string) => void][] = [
  ["is an empty file", (file) => writeFileSync(file, "")],
  ["is a folder", (file) => mkdirSync(file)],
  ["is a link that leads nowhere", (file) => symlinkSync("gone", file)],
  ["names a folder that isn't there", (file) => writeFileSync(file, "/gone/too\n")],
  ["is a named pipe", (file) => execFileSync("mkfifo", [file])], // git waits for good at one.
];
for (const [what, put] of NAMELESS) {
  test(`in a worktree, hive still tells the repo's worktrees while the commondir of the main folder's git folder ${what}, and starts no git that would go through them`, (t) => {
    const { folder, shared } = cardWorktree(t);
    const told = () => {
      const { repo, worktrees } = worktreesOf(folder);
      return [repo, worktrees.map(({ folder, branch }) => `${folder} ${branch}`).sort()];
    };
    const before = told();
    const file = path.join(shared, "commondir");
    put(file);
    assert.deepEqual(told(), before);
    const gits = notesGit(t, folder);
    assert.throws(() => git(folder, "fetch", "--quiet", "origin"), new NoListing(`git can't go through the worktrees of the repo, since its git folder, ${shared}, has a commondir that names no folder or can't be read. Only the git folder of a worktree is to have one. Look at what made it, and then remove ${file}.`, shared));
    assert.deepEqual(gits(), []);
    rmSync(file, { recursive: true });
    git(folder, "fetch", "--quiet", "origin");
  });
}

test("in a git folder elsewhere that hive takes for the repo's main folder, hive starts no git that would go through the worktrees while the commondir of one is empty", (t) => {
  const { checkout } = clonedRepo(t);
  const main = { folder: checkout, gitDir: path.join(checkout, ".git") };
  moveGitDir(main, path.join(path.dirname(checkout), "repo.git"));
  const { gitDir } = main;
  byHand(checkout, path.join(path.dirname(checkout), "by-hand"));
  assert.equal(worktreesOf(checkout).repo, gitDir);
  const file = path.join(gitDir, "worktrees/by-hand/commondir");
  const line = readFileSync(file);
  writeFileSync(file, "");
  const gits = notesGit(t, gitDir);
  for (const at of [gitDir, path.join(gitDir, "refs")]) assert.throws(() => git(at, "fetch", "--quiet", "origin"), (error) => error instanceof NoListing && error.shared === gitDir);
  assert.deepEqual(gits(), []);
  writeFileSync(file, line);
  git(gitDir, "fetch", "--quiet", "origin");
});

/** Each row is how a worktree is made and removed, and whether its note goes with it. */
const REMOVED: [what: string, make: (checkout: string, folder: string) => unknown, remove: (checkout: string, folder: string) => unknown, goes: boolean][] = [
  ["removeWorktree", (checkout) => makeWorktree(checkout, "A card"), (_, folder) => removeWorktree({ folder, branch: "card/a-card" }, git(folder, "rev-parse", "HEAD")), true],
  ["dropWorktree", (checkout) => makeWorktree(checkout, "A card"), (_, folder) => dropWorktree(folder), true],
  ["removeThrowaway", (checkout, folder) => makeThrowaway(checkout, folder, "HEAD"), (checkout, folder) => removeThrowaway(checkout, folder), true],
  ["a person's git", (checkout) => makeWorktree(checkout, "A card"), (checkout, folder) => (git(checkout, "worktree", "remove", folder), git(checkout, "branch", "-D", "card/a-card"), null), false],
];

for (const [what, make, remove, goes] of REMOVED) {
  for (const again of ["hive", "hand"]) {
    test(`a worktree that ${what} removed ${goes ? "leaves no note, and " : ""}works when it is made again by ${again}`, (t) => {
      const { checkout } = clonedRepo(t);
      const folder = path.join(`${checkout}-worktrees`, "a-card");
      const before = notes();
      make(checkout, folder);
      assert.equal(notes().length, before.length + 1, "it is noted");
      assert.equal(remove(checkout, folder), null);
      assert.equal(existsSync(folder), false);
      if (goes) assert.deepEqual(notes(), before);
      if (again === "hive") make(checkout, folder);
      else git(checkout, "worktree", "add", "--quiet", "--detach", folder);
      assert.equal(gitDirIn(folder), path.join(checkout, ".git/worktrees/a-card"));
    });
  }
}

/** Each row is what keeps git from removing a routine's checkout, what makes it so and what puts it right, and what hive then says. */
const UNREMOVED: [what: string, spoil: (made: Made) => void, right: (made: Made) => void, says: RegExp][] = [
  [
    "the commondir of another worktree is empty",
    ({ own }) => writeFileSync(path.join(own, "commondir"), ""),
    ({ own, shared }) => writeFileSync(path.join(own, "commondir"), `${shared}\n`),
    /^git can't go through the worktrees of the repo, since the commondir of .*\/worktrees\/a-card leads to no git folder, /,
  ],
  [
    "the main folder's git folder has a commondir",
    ({ shared }) => writeFileSync(path.join(shared, "commondir"), ""),
    ({ shared }) => rmSync(path.join(shared, "commondir")),
    /^hive runs no git in .*\/repo, since the git folder of its repo, .*\/repo\/\.git, has a commondir, /,
  ],
];

for (const [what, spoil, right, says] of UNREMOVED) {
  test(`a routine's checkout stays whole while ${what}, and goes once that is put right`, (t) => {
    const made = cardWorktree(t);
    const { checkout } = made;
    const folder = path.join(`${checkout}-worktrees`, "a-routine");
    makeThrowaway(checkout, folder, "HEAD");
    writeFileSync(path.join(folder, "new"), "");
    const before = readdirSync(folder);
    spoil(made);
    assert.match(removeThrowaway(checkout, folder)!, says);
    assert.deepEqual(existsSync(folder) && readdirSync(folder), before);
    right(made);
    assert.equal(removeThrowaway(checkout, folder), null);
    assert.equal(existsSync(folder), false);
  });
}

/** Names that HEAD may have after refs/heads/, some of which git takes for no branch. */
const NAMES = ["main", "card/a-card", "é", "a@b", "a.b", "a-", "{a}", "5", "https://gh.test/5", "-a", "--web", "HEAD", "@{1}", "a@{b", "a..b", ".a", "a/.b", "a.", "a.lock", "a.lock/b", "a b", "a\tb", "a\u007fb", "a~b", "a^b", "a:b", "a?b", "a*b", "a[b", "a\\b", "/a", "a/", "a//b"];

test("hive reads the branch of a worktree as git does, and takes a name that git's rules refuse for none", (t) => {
  const { checkout, own, shared } = cardWorktree(t);
  const taken = NAMES.map((name) => {
    writeFileSync(path.join(own, "HEAD"), `ref: refs/heads/${name}\n`);
    return worktreesIn(shared).find(({ gitDir }) => gitDir === own)!.branch;
  });
  assert.deepEqual(taken, NAMES.map((name) => (!name.startsWith("@{") && works(checkout, "check-ref-format", "--branch", name) ? name : null))); // git reads @{1} there as an older branch.
  assert.ok(taken.includes("card/a-card") && taken.includes(null));
});

test("hive notes a worktree over the note of an older one in its place, whose git folder was another", (t) => {
  const { checkout } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  git(checkout, "worktree", "remove", folder);
  git(checkout, "branch", "-D", "card/a-card");
  git(checkout, "worktree", "add", "--quiet", "--detach", path.join(path.dirname(checkout), "elsewhere/a-card")); // It takes the name that git gave the first one.
  makeWorktree(checkout, "A card");
  assert.equal(gitDirIn(folder), path.join(checkout, ".git/worktrees/a-card1"));
});

test("a worktree that hive fails to finish leaves no note", (t) => {
  const { checkout } = clonedRepo(t);
  const before = notes();
  let noted = 0;
  const designs = {
    get system(): never {
      noted = notes().length;
      throw new Error("no design");
    },
  };
  assert.throws(() => makeWorktree(checkout, "A card", () => designs), /no design/);
  assert.equal(noted, before.length + 1, "it was noted by then");
  assert.deepEqual(notes(), before);
});

/** Each row is what is wrong with the note of a worktree, and what makes it so, which gives back what undoes it. */
const UNREAD: [what: string, spoil: (file: string) => () => void][] = [
  ["is damaged", (file) => (writeFileSync(file, "{"), () => {})],
  ["can't be opened", (file) => (chmodSync(file, 0o000), () => chmodSync(file, 0o600))],
  ["is in a folder that can't be opened", () => (chmodSync(NOTES, 0o000), () => chmodSync(NOTES, 0o700))],
];

for (const [what, spoil] of UNREAD) {
  test(`hive runs no git in a worktree whose note ${what}, and does in the repo's main folder`, (t) => {
    const { checkout } = clonedRepo(t);
    const before = new Set(notes().map(([file]) => file));
    const { folder } = makeWorktree(checkout, "A card");
    const file = path.join(NOTES, notes().find(([name]) => !before.has(name))![0]!);
    const undo = spoil(file);
    try {
      const below = path.join(folder, "below");
      mkdirSync(below);
      assert.throws(() => works(below, "status"), (error) => error instanceof NoGitThere && error.folder === folder && !error.gone && error.message.startsWith(`hive runs no git in ${folder}, since its note of where the git folder is, ${file}, can't be read: `));
      assert.equal(checkoutOf(checkout), checkout);
    } finally {
      undo();
    }
  });
}
