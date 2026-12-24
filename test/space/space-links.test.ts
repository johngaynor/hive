// Starts hive: space repo, space remove, space rename, factories
// What hive space repo does about a link that it can't follow, and hive space remove.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readlinkSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { expanded } from "../../src/factory/expand.ts";
import { readFactory } from "../../src/factory/factory.ts";
import { git } from "../../src/git/git.ts";
import { forgetPlace } from "../../src/git/place.ts";
import { readRun, saveRun } from "../../src/card/run-file.ts";
import { lockWatch } from "../../src/watch/file.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { DEFAULT, clonedRepo, inSpace, newRun, whyBare } from "../fake-claude.ts";
import { hive } from "../fake-cli.ts";
import { sharedDefault, strict } from "../factory/imports-shared.ts";
import "../leftovers.ts";
import { SPACES, linkedOutside, newRepo, spaces, spacesAndRepos, twoRepos } from "./space-shared.ts";

/** The .git of a repo that the space's repos has a link to as `web`, beside A. */
function shutGit(t: TestContext, space: string): string {
  const { checkout } = clonedRepo(t, { space: false });
  symlinkSync(checkout, path.join(space, "repos/web"));
  return path.join(checkout, ".git");
}

/** A worktree of a repo, which the space's repos has a link to as `web`, beside A, and the repo's .git, where the file .git of the worktree leads. */
function linkedWorktree(t: TestContext, space: string): { worktree: string; dotGit: string } {
  const { checkout } = clonedRepo(t, { space: false });
  const worktree = `${checkout}-worktree`;
  git(checkout, "worktree", "add", "--quiet", "-b", "other", worktree);
  symlinkSync(worktree, path.join(space, "repos/web"));
  return { worktree, dotGit: path.join(checkout, ".git") };
}

/** A repo, and a repo in a folder inside it, which the space's repos has a link to as `web`, beside A. */
function linkedInside(t: TestContext, space: string): { outer: string; inner: string } {
  const outer = clonedRepo(t, { space: false }).checkout;
  const inner = path.join(outer, "code/web");
  git(outer, "init", "--quiet", inner);
  symlinkSync(inner, path.join(space, "repos/web"));
  return { outer, inner };
}

/** Why hive can't follow a link to a folder that it has no permission to read, up to the path. */
const DENIED = "EACCES: permission denied, ";

/** Why hive can't follow a link to a folder with the .git `dotGit` in it or above it, which git can't use. */
const noUse = (dotGit: string) => `git finds no checkout there, though there is a ${dotGit}`;

/** Each row is the names of a space and of a link in it, one of which would be read as a flag. */
const LIKE_FLAGS: [space: string, link: string][] = [["-acme", "web"], ["acme-flag", "--json"]];

for (const [name, link] of LIKE_FLAGS) {
  test(`the command that hive space repo --add gives for the link ${link} of the space ${name}, which it can't follow, takes only that link out`, (t) => {
    const { a, b } = twoRepos(t);
    const space = inSpace(t, clonedRepo(t, { space: false }).checkout, { name });
    const before = readdirSync(path.join(space, "repos"));
    symlinkSync(link, path.join(space, "repos", link));
    const refused = hive(a, "space", "repo", "--add", "--", name, b);
    assert.equal(refused.status, 1, refused.stdout);
    const command = refused.stderr.trimEnd().split("\n").at(-1)!.replace("Let hive read it, or take that link out first: hive ", "");
    assert.equal(command, `space repo --remove -- '${name}' '${link}'`);
    const args = spawnSync("sh", ["-c", `printf '%s\\n' ${command}`], { encoding: "utf8" }).stdout.trimEnd().split("\n");
    const { status, stderr } = hive(a, ...args);
    assert.equal(status, 0, stderr);
    assert.deepEqual(readdirSync(path.join(space, "repos")), before);
  });
}

/** Each row is where the space's link web leads that hive can't follow, and what makes that link and gives the folder to shut for it, if any, and why hive can't follow it, up to a path that the file system names. */
const LEADS_UNREAD: [what: string, make: (t: TestContext, space: string) => { shut: string | null; why: string }][] = [
  ["into a folder that can't be read", (t, space) => ({ shut: linkedOutside(t, space).folder, why: DENIED })],
  ["to a folder that can't be read", (t, space) => ({ shut: linkedOutside(t, space).inside, why: DENIED })],
  [
    "to a repo whose .git can't be read",
    (t, space) => {
      const dotGit = shutGit(t, space);
      return { shut: dotGit, why: noUse(dotGit) };
    },
  ],
  [
    "to a repo whose .git/HEAD can't be read",
    (t, space) => {
      const dotGit = shutGit(t, space);
      return { shut: path.join(dotGit, "HEAD"), why: noUse(dotGit) };
    },
  ],
  [
    "to a repo with files whose config has core.bare on",
    (t, space) => {
      const checkout = path.dirname(shutGit(t, space));
      git(checkout, "config", "core.bare", "true");
      return { shut: null, why: whyBare(checkout) };
    },
  ],
  [
    "to a repo whose .git git can't use, inside a repo with files whose config has core.bare on",
    (t, space) => {
      const { outer, inner } = linkedInside(t, space);
      git(outer, "config", "core.bare", "true");
      rmSync(path.join(inner, ".git/HEAD"));
      return { shut: null, why: noUse(path.join(inner, ".git")) };
    },
  ],
  [
    "to a worktree whose repo's .git can't be read",
    (t, space) => {
      const { worktree, dotGit } = linkedWorktree(t, space);
      return { shut: dotGit, why: noUse(path.join(worktree, ".git")) };
    },
  ],
  [
    "to a folder in a repo whose .git can't be read",
    (t, space) => {
      const { checkout } = clonedRepo(t, { space: false });
      mkdirSync(path.join(checkout, "packages/web"), { recursive: true });
      symlinkSync(path.join(checkout, "packages/web"), path.join(space, "repos/web"));
      return { shut: path.join(checkout, ".git"), why: noUse(path.join(checkout, ".git")) };
    },
  ],
  [
    "to a repo inside another repo, whose own .git can't be read",
    (t, space) => {
      const { outer, inner } = linkedInside(t, space);
      return { shut: path.join(inner, ".git"), why: `git finds the checkout ${outer} there, and not one of ${path.join(inner, ".git")}` };
    },
  ],
  [
    "to a worktree whose repo is gone",
    (t, space) => {
      const { worktree, dotGit } = linkedWorktree(t, space);
      rmSync(path.dirname(dotGit), { recursive: true });
      return { shut: null, why: noUse(path.join(worktree, ".git")) };
    },
  ],
  [
    "to a folder whose .git is a link that leads nowhere",
    (t, space) => {
      const dotGit = path.join(linkedOutside(t, space).inside, ".git");
      symlinkSync("gone", dotGit);
      return { shut: null, why: noUse(dotGit) };
    },
  ],
  ["to itself", (_, space) => (symlinkSync("web", path.join(space, "repos/web")), { shut: null, why: "ELOOP: " })],
];

for (const [what, make] of LEADS_UNREAD) {
  test(`when the link web leads ${what}, hive space repo --add says why, with exit 1, and how to take that link out, and changes nothing, also with --json`, (t) => {
    const { b, space, name } = twoRepos(t);
    const { shut, why } = make(t, space);
    const before = spacesAndRepos();
    if (shut !== null) chmodSync(shut, 0o000);
    try {
      const plain = hive(b, "space", "repo", name, b, "--add");
      assert.deepEqual([plain.status, plain.stdout], [1, ""], plain.stderr);
      const json = hive(b, "space", "repo", name, b, "--add", "--json");
      assert.deepEqual([json.status, json.stderr], [1, ""], json.stdout);
      const { refused } = JSON.parse(json.stdout) as { refused: string };
      for (const said of [plain.stderr.trimEnd(), refused]) {
        const [first, ...rest] = said.split("\n");
        assert.ok(first!.startsWith(`The repo of the space ${name} can't be changed, since hive can't read where repos/web leads, so it can't tell which repos the space would have: ${why}`), first);
        assert.deepEqual(rest, [`Let hive read it, or take that link out first: hive space repo '${name}' --remove 'web'`]);
      }
    } finally {
      if (shut !== null) chmodSync(shut, 0o755); // So that it can be cleared away.
    }
    assert.deepEqual(spacesAndRepos(), before);
  });
}

/** Each row is where the space's link web leads that is in a checkout which git can use, and what makes that link. */
const LEADS_TO_REPO: [what: string, make: (t: TestContext, space: string) => void][] = [
  ["to a worktree", (t, space) => void linkedWorktree(t, space)],
  ["to a repo inside another repo", (t, space) => void linkedInside(t, space)],
  [
    "to a folder in a repo",
    (t, space) => {
      const { checkout } = clonedRepo(t, { space: false });
      mkdirSync(path.join(checkout, "packages/web"), { recursive: true });
      symlinkSync(path.join(checkout, "packages/web"), path.join(space, "repos/web"));
    },
  ],
];

for (const [what, make] of LEADS_TO_REPO) {
  test(`hive space repo --remove <another name> has nothing to note when the link web leads ${what}`, (t) => {
    const { b, space, name, old } = twoRepos(t);
    make(t, space);
    const { status, stdout, stderr } = hive(b, "space", "repo", name, "--remove", path.basename(old), "--json");
    assert.equal(status, 0, stderr || stdout);
    assert.deepEqual((JSON.parse(stdout) as { untouched: string[] }).untouched, []);
  });
}

/** What hive notes of the link `one`, which it can't follow because of `why`, when the link stays, or when it goes. */
const cantFollow = (one: string, stays: boolean, why: string) =>
  stays
    ? `hive can't read where repos/${one} leads, so it can't tell whether the space has a repo there, or whether a hive watch runs there that has to be started again: ${why}`
    : `hive can't read where repos/${one} led, so it can't tell whether a hive watch runs there that has to be started again: ${why}`;

/** Each row is a form of hive space repo that goes on though the link web can't be followed: what follows the space, the links that it leaves, whether it says that web stays, and whether that no card starts. */
const GOES_ON: [form: string, args: (it: { b: string; old: string }) => string[], left: (it: { b: string; old: string }) => string[], stays: boolean, noRepo: boolean][] = [
  ["--remove web", () => ["--remove", "web"], ({ old }) => [path.basename(old)], false, false],
  ["--remove", () => ["--remove"], () => [], false, true],
  ["<main folder>", ({ b }) => [b], () => ["repo"], false, false],
  ["--remove <another name>", ({ old }) => ["--remove", path.basename(old)], () => ["web"], true, false],
];

// Why web can't be followed is found in the same way for every form, so the forms that take it out are tried with the first row of LEADS_UNREAD only. The form that leaves it there is tried with every row, since hive then follows web a second time, to count the repos that are left.
for (const [at, [what, make]] of LEADS_UNREAD.entries()) {
  for (const [form, argsOf, left, stays, noRepo] of GOES_ON.filter(([, , , webStays]) => webStays || at === 0)) {
    test(`hive space repo ${form} goes on when the link web leads ${what}, and says what it can't tell`, (t) => {
      const it = twoRepos(t);
      const { b, space, name } = it;
      const { shut, why } = make(t, space);
      const linked = readdirSync(path.join(space, "repos")).sort().map((one) => ({ link: `repos/${one}`, to: readlinkSync(path.join(space, "repos", one)) }));
      if (shut !== null) chmodSync(shut, 0o000);
      try {
        const { status, stdout, stderr } = hive(b, "space", "repo", name, ...argsOf(it), "--json");
        assert.equal(status, 0, stderr || stdout);
        const { untouched, links } = JSON.parse(stdout) as { untouched: string[]; links: { removed: unknown } };
        assert.deepEqual(links.removed, linked.filter(({ link }) => !left(it).includes(path.basename(link))));
        assert.ok(untouched[0]?.startsWith(cantFollow("web", stays, why)), untouched[0]);
        assert.deepEqual(untouched.slice(1), noRepo ? [`No card starts in the space ${name} until it has a repo again. To add one: hive space repo "${name}" "<repo's main folder>"`] : []);
      } finally {
        if (shut !== null) chmodSync(shut, 0o755); // So that it can be cleared away.
      }
      assert.deepEqual(readdirSync(path.join(space, "repos")), left(it));
    });
  }
}

test("hive space repo --remove <name> takes out each of two links that can't be followed, one after the other", (t) => {
  const { a, space, name, old } = twoRepos(t);
  const { folder, inside } = linkedOutside(t, space);
  symlinkSync(inside, path.join(space, "repos/app"));
  chmodSync(folder, 0o000);
  try {
    for (const [one, notes] of [
      ["web", [cantFollow("app", true, DENIED), cantFollow("web", false, DENIED)]],
      ["app", [cantFollow("app", false, DENIED)]],
    ] as const) {
      const { status, stdout, stderr } = hive(a, "space", "repo", name, "--remove", one, "--json");
      assert.equal(status, 0, stderr || stdout);
      const { untouched } = JSON.parse(stdout) as { untouched: string[] };
      assert.equal(untouched.length, notes.length, untouched.join("\n"));
      for (const [at, note] of notes.entries()) assert.ok(untouched[at]!.startsWith(note), untouched[at]);
    }
  } finally {
    chmodSync(folder, 0o755); // So that it can be cleared away.
  }
  assert.deepEqual(readdirSync(path.join(space, "repos")), [path.basename(old)]);
});

/** A repo in a space of its own with the space's own factory small, and the space's folder, name and the name of its link to the repo. */
function spaced(t: TestContext): { checkout: string; space: string; name: string; link: string } {
  const { checkout, name } = newRepo(t);
  const space = inSpace(t, checkout, { name, factories: ["small"] });
  return { checkout, space, name, link: path.basename(path.dirname(checkout)) };
}

/** What can be seen of a checkout: the names in its folder and what git says has changed. */
function lookOf(checkout: string): { files: string[]; status: string } {
  return { files: readdirSync(checkout).sort(), status: git(checkout, "status", "--porcelain") };
}

test("hive space remove deletes the space, its links and its own factories, and the repo is still there, and a card under way through hive's factory keeps it", (t) => {
  const { checkout, space, name, link } = spaced(t);
  const card = "Keeps hive's factory";
  const { folder } = makeWorktree(checkout, card);
  saveRun({ ...newRun(card, folder), factory: DEFAULT });
  const before = lookOf(checkout);
  const { status, stdout, stderr } = hive(checkout, "space", "remove", name);
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.ok(stdout.startsWith(`Removed the space ${name} from ${space}:\n  repos/${link} → ${checkout}, removed\n  factories/small, deleted\nLeft as it is:\n  ${checkout}, which repos/${link} led to, is still there, as it was.\n`), stdout);
  assert.equal(existsSync(space), false);
  assert.deepEqual(readdirSync(SPACES).filter((one) => one.startsWith(".")), [], "no half-removed space is left");
  assert.deepEqual(lookOf(checkout), before);
  assert.equal(readRun(folder)?.factory, DEFAULT);
  const listed = JSON.parse(hive(checkout, "factories", "--json").stdout) as { spaces: { name: string }[] };
  assert.equal(listed.spaces.find((one) => one.name === name), undefined);
});

/** Each row is what a link leads to, whether that is a folder whose .git leads to the bare repo or the bare repo itself, and the exit code of adding a repo beside it, which hive refuses at a .git where git finds no checkout. */
const BARE: [what: string, inProject: boolean, add: number][] = [
  ["a bare repo", false, 0],
  ["a folder whose .git leads to a bare repo", true, 1],
];
for (const [what, inProject, add] of BARE) {
  test(`hive space repo, hive space remove and hive space rename go on as before with a link to ${what}, once that repo has a commondir`, (t) => {
    const { a, b, space, name, old } = twoRepos(t);
    const project = path.join(path.dirname(a), "project");
    const bare = path.join(project, "bare.git");
    git(path.dirname(a), "init", "--quiet", "--bare", bare);
    if (inProject) writeFileSync(path.join(project, ".git"), "gitdir: ./bare.git\n");
    symlinkSync(inProject ? project : bare, path.join(space, "repos/bare"));
    cpSync(DEFAULT, path.join(space, "factories/own"), { recursive: true }); // Without one, hive space remove looks for no card under way.
    const says = () =>
      [["repo", name, b, "--add"], ["repo", name, "--remove", path.basename(old)], ["remove", name], ["rename", name, `${name}-now`]].map((args) => {
        const { status, stdout, stderr } = hive(b, "space", ...args, "--dry-run");
        return { status, stdout, stderr };
      });
    const before = says();
    assert.deepEqual(before.map(({ status }) => status), [add, 0, 0, 0]);
    for (const text of [`${b}/.git\n`, ""]) {
      writeFileSync(path.join(bare, "commondir"), text);
      assert.deepEqual(says(), before);
    }
  });
}

for (const [what, linked] of [["a repo", "inner"], ["a folder in a repo", "inner/src"]] as const) {
  test(`hive space rename is refused with a link to ${what} whose .git git can't use, in a folder whose .git leads to a bare repo, also once that has a commondir`, (t) => {
    const { a, b, space, name } = twoRepos(t);
    const project = path.join(path.dirname(a), "project");
    git(path.dirname(a), "init", "--quiet", "--bare", "project/bare.git");
    writeFileSync(path.join(project, ".git"), "gitdir: ./bare.git\n");
    for (const made of ["inner/.git", "inner/src"]) mkdirSync(path.join(project, made), { recursive: true });
    symlinkSync(path.join(project, linked), path.join(space, "repos/inner"));
    const refused = (why: string) => {
      const { status, stderr } = hive(b, "space", "rename", name, `${name}-now`, "--dry-run");
      assert.equal(status, 1);
      assert.ok(stderr.includes(`git can't open ${project}/inner/.git: ${why}`), stderr);
    };
    refused("fatal: ");
    writeFileSync(path.join(project, "bare.git/commondir"), "");
    refused(`hive runs no git in ${project}, since `);
  });
}

/** A repo in a space of its own with the space's own factory, and the worktree of a card of the repo. */
type Going = { checkout: string; space: string; name: string; folder: string };

/** Such a repo that has files. */
function withFiles(t: TestContext): Going {
  const { checkout, space, name } = spaced(t);
  return { checkout, space, name, folder: makeWorktree(checkout, "A card").folder };
}

/** Such a repo that is a bare one, to whose folder the space's link leads. */
function withNone(t: TestContext): Going {
  const { checkout, name } = newRepo(t);
  const [bare, folder] = ["bare.git", "a-card"].map((one) => path.join(path.dirname(checkout), one)) as [string, string];
  git(path.dirname(checkout), "clone", "--quiet", "--bare", checkout, bare);
  git(bare, "worktree", "add", "--quiet", "-b", "card/a-card", folder);
  return { checkout: bare, space: inSpace(t, bare, { name, factories: ["small"] }), name, folder };
}

/** How hive says that it can't tell whether a card is under way in the worktree `folder`. */
const saysUntold = (_: string, folder: string) => `, since git can't use the worktree ${folder}, so hive can't tell whether a card is under way there: fatal: `;

/** Each row is what has become of a repo, what makes it so, and what hive says of a card that is under way there through the space's own factory, given the repo's main folder and the card's worktree. The repo is one with files, unless `make` makes another. */
const UNDER_WAY: [what: string, spoil: (checkout: string, folder: string) => void, says: (checkout: string, folder: string) => string, make?: (t: TestContext) => Going][] = [
  ["the repo is a bare one", () => {}, (_, folder) => `:\n  ${folder}\n`, withNone],
  ["the repo is a bare one whose git folder has a commondir", (bare) => writeFileSync(path.join(bare, "commondir"), ""), (_, folder) => `:\n  ${folder}\n`, withNone],
  ["the repo is a bare one whose HEAD is gone", (bare) => rmSync(path.join(bare, "HEAD")), () => "fatal: ", withNone],
  ["the repo is a bare one whose config git can't read", (bare) => writeFileSync(path.join(bare, "config"), "[\n"), () => "fatal: ", withNone],
  ["git can't use the card's worktree, which hive has no note of", (_, folder) => (forgetPlace(folder), writeFileSync(path.join(folder, ".git"), "gitdir: /gone\n")), saysUntold],
  ["git can't use the card's worktree, in a bare repo", (_, folder) => writeFileSync(path.join(folder, ".git"), "gitdir: /gone\n"), saysUntold, withNone],
  [
    "git can't open the repo's main folder, which is in a repo with files whose config has core.bare on",
    (checkout) => {
      const outer = path.dirname(checkout);
      git(outer, "init", "--quiet");
      git(outer, "read-tree", "--empty"); // It makes the index.
      git(outer, "config", "core.bare", "true");
      rmSync(path.join(checkout, ".git/HEAD"));
    },
    (checkout) => `${checkout}/.git`,
  ],
  ["core.bare is on in the repo's config", (checkout) => git(checkout, "config", "core.bare", "true"), (_, folder) => `:\n  ${folder}\n`],
  ["git can't open the repo's main folder", (checkout) => rmSync(path.join(checkout, ".git/HEAD")), () => "fatal: not a git"],
  ["the repo's git folder has a commondir", (checkout) => writeFileSync(path.join(checkout, ".git/commondir"), ""), (checkout) => `hive runs no git in ${checkout}, since `],
  [
    "core.bare is on in the repo's config and its git folder has a commondir",
    (checkout) => {
      git(checkout, "config", "core.bare", "true");
      writeFileSync(path.join(checkout, ".git/commondir"), "");
    },
    (checkout) => `hive runs no git in ${checkout}, since `,
  ],
];
for (const [what, spoil, says, make = withFiles] of UNDER_WAY) {
  test(`hive space remove and hive space rename leave the space of a card that is under way through its own factory as it is, also when ${what}`, (t) => {
    const { checkout, space, name, folder } = make(t);
    saveRun({ ...newRun("A card", folder), factory: path.join(space, "factories/small") });
    spoil(checkout, folder);
    const before = spaces();
    for (const args of [["remove", name], ["rename", name, `${name}-now`]]) {
      const { status, stdout, stderr } = hive(path.dirname(checkout), "space", ...args);
      assert.deepEqual([status, stdout], [1, ""], args[0]);
      assert.ok(stderr.includes(says(checkout, folder)), stderr);
      assert.deepEqual(spaces(), before);
    }
  });
}

/** Each row is what a link of a space leads to that has no card, and what makes it in `folder`, which is in no repo. */
const NO_CARDS: [what: string, make: (t: TestContext, folder: string) => string][] = [
  ["a folder in no repo", (_, folder) => folder],
  ["a folder in no repo that has a folder called worktrees", (_, folder) => (mkdirSync(path.join(folder, "worktrees/one"), { recursive: true }), folder)],
  [
    "a file in a repo",
    (t) => {
      const file = path.join(clonedRepo(t, { space: false }).checkout, "notes.txt");
      writeFileSync(file, "");
      return file;
    },
  ],
];
for (const [what, make] of NO_CARDS) {
  test(`hive space remove and hive space rename go on with a space that has a factory of its own and a link to ${what}`, (t) => {
    const { checkout, space, name } = spaced(t);
    const to = make(t, path.dirname(checkout));
    assert.ok(existsSync(to));
    symlinkSync(to, path.join(space, "repos/web"));
    for (const args of [["remove", name], ["rename", name, `${name}-now`]]) {
      const { status, stderr } = hive(checkout, "space", ...args, "--dry-run");
      assert.deepEqual([status, stderr], [0, ""], args[0]);
    }
  });
}

test("hive space remove refuses a space with a factory of its own while git can't open its repo, until that link is taken out, and removes one with no factory of its own", (t) => {
  const { checkout, space, name, link } = spaced(t);
  rmSync(path.join(checkout, ".git/HEAD"));
  const { status, stdout, stderr } = hive(path.dirname(checkout), "space", "remove", name);
  assert.deepEqual([status, stdout], [1, ""]);
  assert.ok(stderr.includes(`The space ${name} can't be removed, since hive can't open the repo that repos/${link} leads to, so it can't tell whether a card is under way there through the space's own factories, which would go with it: fatal: not a git repository`), stderr);
  assert.ok(stderr.trimEnd().endsWith(`\nPut that right, or take that link out first: hive space repo '${name}' --remove '${link}'`), stderr);
  assert.equal(hive(path.dirname(checkout), "space", "repo", name, "--remove", link).status, 0);
  assert.equal(hive(path.dirname(checkout), "space", "remove", name).status, 0);
  assert.equal(existsSync(space), false);

  const none = newRepo(t);
  const plain = inSpace(t, none.checkout, { name: none.name });
  rmSync(path.join(none.checkout, ".git/HEAD"));
  assert.equal(hive(path.dirname(checkout), "space", "remove", none.name).status, 0);
  assert.equal(existsSync(plain), false);
});

test("hive space remove isn't held back by a card under way whose factory was expanded from one of the space's own, which goes on", (t) => {
  const { sha } = sharedDefault(t, () => {}, { ownHome: false });
  const { checkout, space, name } = spaced(t);
  const from = strict(path.join(space, "factories/small"), sha);
  const card = "Goes through what small expanded to";
  const { folder } = makeWorktree(checkout, card);
  saveRun({ ...newRun(card, folder), factory: expanded(from), from });
  const { status, stderr } = hive(checkout, "space", "remove", name);
  assert.deepEqual([status, stderr], [0, ""]);
  assert.equal(existsSync(space), false);
  assert.equal(readFactory(readRun(folder)!.factory).name, "Strict");
});

test("hive space remove says that a watch of the repo starts no card until the repo is in a space again, only when one runs", (t) => {
  for (const runs of [true, false]) {
    const { checkout, name } = spaced(t);
    const free = runs ? lockWatch(checkout)! : () => {};
    try {
      const { status, stdout } = hive(checkout, "space", "remove", name);
      assert.equal(status, 0);
      const note = `A hive watch runs for ${checkout}, and starts no card until the repo is in a space again.`;
      assert.equal(stdout.includes(note), runs, stdout);
    } finally {
      free();
    }
  }
});

test("hive space remove --json gives what it removed, or with --dry-run what it would remove, and --dry-run deletes nothing", (t) => {
  const { checkout, space, name, link } = spaced(t);
  const dry = hive(checkout, "space", "remove", name, "--dry-run");
  assert.equal(dry.status, 0, dry.stderr);
  assert.ok(dry.stdout.startsWith(`The space ${name} would be removed from ${space}, but --dry-run deletes nothing:\n  repos/${link} → ${checkout}, removed\n`), dry.stdout);
  assert.ok(existsSync(path.join(space, "factories/small")));
  for (const dryRun of [true, false]) {
    const { status, stdout, stderr } = hive(checkout, "space", "remove", name, "--json", ...(dryRun ? ["--dry-run"] : []));
    assert.equal(stderr, "");
    assert.equal(status, 0);
    assert.deepEqual(JSON.parse(stdout), {
      space: name,
      folder: space,
      removed: !dryRun,
      links: { removed: [{ link: `repos/${link}`, to: checkout }] },
      factories: ["small"],
      untouched: [`${checkout}, which repos/${link} led to, is still there, as it was.`, `The label Space/${name} is left in Linear, on the issues that have it.`],
    });
    assert.equal(existsSync(space), dryRun);
  }
});

/** Each row is what is wrong, how it comes about, as the name of the space to remove and more that the refusal says, and what hive says of it. */
const UNREMOVED: [what: string, ask: (t: TestContext) => { name: string; more?: string[] }, says: string][] = [
  ["there is no such space", () => ({ name: "nosuch" }), `there is no space ${SPACES}/nosuch`],
  ["the name is empty", () => ({ name: "" }), "a space needs a name"],
  ["the name is ..", () => ({ name: ".." }), "whose names start with a dot"],
  ["the name starts with a dot", () => ({ name: ".acme" }), "whose names start with a dot"],
  ["the name has a /", () => ({ name: "a/b" }), "the name of one folder"],
  [
    "a folder in its repos is no link",
    (t) => {
      const { space, name } = spaced(t);
      mkdirSync(path.join(space, "repos/extra"));
      return { name, more: [path.join(space, "repos/extra")] };
    },
    "is no link",
  ],
  [
    "a file in its repos is no link",
    (t) => {
      const { space, name } = spaced(t);
      writeFileSync(path.join(space, "repos/notes"), "");
      return { name, more: [path.join(space, "repos/notes")] };
    },
    "is no link",
  ],
  [
    "a card under way goes through one of its own factories",
    (t) => {
      const { checkout, space, name } = spaced(t);
      const card = "Goes through small";
      const { folder } = makeWorktree(checkout, card);
      saveRun({ ...newRun(card, folder), factory: path.join(space, "factories/small") });
      return { name, more: [`  ${folder}`, "hive stop"] };
    },
    "under way through the space's own factories",
  ],
];

for (const [what, ask, says] of UNREMOVED) {
  test(`when ${what}, hive space remove says why, with exit 1, and removes nothing, also with --json`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const { name, more = [] } = ask(t);
    const before = spaces();
    const all = existsSync(SPACES) ? readdirSync(SPACES, { recursive: true }).map(String).sort() : [];
    const plain = hive(checkout, "space", "remove", name);
    assert.equal(plain.status, 1, plain.stderr);
    assert.equal(plain.stdout, "");
    for (const said of [says, ...more]) assert.ok(plain.stderr.includes(said), `${said} is in ${plain.stderr}`);
    const json = hive(checkout, "space", "remove", name, "--json");
    assert.equal(json.status, 1, json.stderr);
    assert.equal(json.stderr, "");
    const { refused } = JSON.parse(json.stdout) as { refused: string };
    assert.ok(refused.includes(says), `${says} is in ${refused}`);
    assert.deepEqual(spaces(), before);
    assert.deepEqual(existsSync(SPACES) ? readdirSync(SPACES, { recursive: true }).map(String).sort() : [], all);
  });
}
