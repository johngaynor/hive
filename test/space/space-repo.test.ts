// Starts hive: space repo, watching
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { factoryOf } from "../../src/space/space.ts";
import { git } from "../../src/git/git.ts";
import { lockWatch } from "../../src/watch/file.ts";
import { clonedRepo, inSpace, linkSecondRepo, ownDefault, ownSpaceFolder } from "../fake-claude.ts";
import { hive } from "../fake-cli.ts";
import "../leftovers.ts";
import { SPACES, labelsNote, linkedOutside, spacesAndRepos, twoRepos } from "./space-shared.ts";

test("hive space repo puts the new repo in place of the space's links, and hive then acts on it from the space's folder", (t) => {
  const { a, b, space, name, old } = twoRepos(t);
  const [second] = linkSecondRepo(t, space, a);
  symlinkSync(path.join(a, "gone"), path.join(space, "repos/broken"));
  const { status, stdout, stderr } = hive(b, "space", "repo", name, b);
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.equal(stdout, `Changed the repo of the space ${name} in ${space}:\n  repos/repo → ${b}\n  repos/api → ${second}, removed\n  repos/broken → ${path.join(a, "gone")}, removed\n  ${old} → ${a}, removed\n`);
  assert.deepEqual(readdirSync(path.join(space, "repos")), ["repo"]);
  assert.equal(readlinkSync(path.join(space, "repos/repo")), b);
  assert.equal(readFileSync(path.join(space, "hive.yaml"), "utf8"), "factory: default\n");
  const watching = (cwd: string) => {
    const { status, stdout, stderr } = hive(cwd, "watching");
    return { status, stdout, stderr };
  };
  const there = watching(b);
  assert.equal(there.status, 0, there.stderr);
  assert.deepEqual(watching(space), there);
  assert.equal(factoryOf(b), ownDefault(space));
});

test("hive space repo makes the space's repos when it has none", (t) => {
  const { b, space, name } = twoRepos(t);
  rmSync(path.join(space, "repos"), { recursive: true });
  const { status, stdout, stderr } = hive(b, "space", "repo", name, b);
  assert.equal(status, 0, stderr);
  assert.equal(stdout, `Changed the repo of the space ${name} in ${space}:\n  repos/repo → ${b}\n`);
  assert.equal(readlinkSync(path.join(space, "repos/repo")), b);
});

test("hive space repo --add adds the repo and keeps the space's links, and says which labels its issues need and which watches have to be started again", (t) => {
  const { a, b, space, name, old } = twoRepos(t);
  for (const watched of [a, b]) t.after(lockWatch(watched)!);
  const { status, stdout, stderr } = hive(b, "space", "repo", name, b, "--add");
  assert.equal(stderr, "");
  assert.equal(status, 0);
  const watch = (repo: string) => `  A hive watch runs for ${repo} (pid ${process.pid}), started before this change: stop it and start it again, so that it watches the space as it is now.\n`;
  assert.equal(stdout, `Added a repo to the space ${name} in ${space}:\n  repos/repo → ${b}\nLeft as it is:\n  ${labelsNote(name, [[path.basename(old), a], ["repo", b]])}\n${watch(a)}${watch(b)}`);
  assert.deepEqual(spacesAndRepos()[name], { yaml: "factory: default\n", repos: { [path.basename(old)]: a, repo: b } });
});

/** Each row is what the space's repos has before a repo is added, how it comes about, the links that are kept, and the repos that the line on the labels names, in order, or null when there is no such line. */
const COUNTED: [what: string, set: (it: { a: string; space: string; old: string }) => void, kept: (it: { a: string; space: string; old: string }) => Record<string, string>, named: ((it: { a: string; b: string }) => [string, string][]) | null][] = [
  ["isn't there", ({ space }) => rmSync(path.join(space, "repos"), { recursive: true }), () => ({}), null],
  [
    "has only a link that leads nowhere",
    ({ a, space, old }) => {
      rmSync(path.join(space, old));
      symlinkSync(path.join(a, "gone"), path.join(space, "repos/broken"));
    },
    ({ a }) => ({ broken: path.join(a, "gone") }),
    null,
  ],
  [
    "has only a link to a folder in no checkout",
    ({ a, space, old }) => {
      rmSync(path.join(space, old));
      symlinkSync(path.dirname(a), path.join(space, "repos/plain")); // The folder that the checkout is in, which is in none itself.
    },
    ({ a }) => ({ plain: path.dirname(a) }),
    null,
  ],
  [
    "has only a link to a file",
    ({ space, old }) => {
      rmSync(path.join(space, old));
      symlinkSync(path.join(space, "hive.yaml"), path.join(space, "repos/file"));
    },
    ({ space }) => ({ file: path.join(space, "hive.yaml") }),
    null,
  ],
  [
    "has two links to one repo",
    ({ a, space }) => symlinkSync(a, path.join(space, "repos/again")),
    ({ a, old }) => ({ again: a, [path.basename(old)]: a }),
    ({ a, b }) => [["again", a], ["repo", b]],
  ],
  [
    "has a repo whose name comes after the new one's",
    ({ space, old }) => renameSync(path.join(space, old), path.join(space, "repos/web")),
    ({ a }) => ({ web: a }),
    ({ a, b }) => [["repo", b], ["web", a]],
  ],
];

for (const [what, set, kept, named] of COUNTED) {
  test(`when the space's repos ${what}, hive space repo --add ${named === null ? "says nothing of labels" : "names each repo once, by name"}`, (t) => {
    const it = twoRepos(t);
    const { b, space, name } = it;
    set(it);
    const { status, stdout, stderr } = hive(b, "space", "repo", name, b, "--add");
    assert.equal(status, 0, stderr);
    const note = named === null ? "" : `Left as it is:\n  ${labelsNote(name, named(it))}\n`;
    assert.equal(stdout, `Added a repo to the space ${name} in ${space}:\n  repos/repo → ${b}\n${note}`);
    assert.deepEqual(spacesAndRepos()[name]?.repos, { ...kept(it), repo: b });
  });
}

test("hive space repo --remove takes the links out, and says that no card starts until the space has a repo again", (t) => {
  const { a, b, space, name, old } = twoRepos(t);
  symlinkSync(b, path.join(space, "repos/web"));
  const { status, stdout, stderr } = hive(a, "space", "repo", name, "--remove");
  assert.equal(stderr, "");
  assert.equal(status, 0);
  const lines = [`  ${old} → ${a}, removed`, `  repos/web → ${b}, removed`].sort();
  assert.equal(
    stdout,
    `Took the repo out of the space ${name} in ${space}:\n${lines.join("\n")}\nLeft as it is:\n  No card starts in the space ${name} until it has a repo again. To add one: hive space repo "${name}" "<repo's main folder>"\n`,
  );
  assert.deepEqual(readdirSync(path.join(space, "repos")), []);
  assert.equal(readFileSync(path.join(space, "hive.yaml"), "utf8"), "factory: default\n");
  assert.ok(existsSync(a) && existsSync(b));
});

test("hive space repo --remove <name> takes only that link out, and names the watch of each repo that the space had", (t) => {
  const { a, b, space, name, old } = twoRepos(t);
  symlinkSync(b, path.join(space, "repos/web"));
  writeFileSync(path.join(space, "repos/.DS_Store"), "");
  for (const watched of [a, b]) t.after(lockWatch(watched)!);
  const { status, stdout, stderr } = hive(a, "space", "repo", name, "--remove", "web");
  assert.equal(stderr, "");
  assert.equal(status, 0);
  const [header, removed, left, ...notes] = stdout.trimEnd().split("\n");
  assert.deepEqual([header, removed, left], [`Took the repo web out of the space ${name} in ${space}:`, `  repos/web → ${b}, removed`, "Left as it is:"]);
  const note = (watched: string) => `  A hive watch runs for ${watched} (pid ${process.pid}), started before this change: stop it and start it again, so that it watches the space as it is now.`;
  assert.deepEqual(notes.sort(), [note(a), note(b)].sort());
  assert.deepEqual(readdirSync(path.join(space, "repos")).sort(), [".DS_Store", path.basename(old)].sort());
  assert.equal(readlinkSync(path.join(space, old)), a);
  assert.ok(existsSync(path.join(a, ".git")) && existsSync(path.join(b, ".git")));
});

/** Each row is where the one link that is left leads, which is no git checkout, and what makes that in `folder`, a folder in none. */
const LEADS_TO_NO_REPO: [what: string, make: (folder: string) => string][] = [
  ["nowhere", (folder) => path.join(folder, "gone")],
  ["to a plain folder", (folder) => folder],
  [
    "to a plain file",
    (folder) => {
      writeFileSync(path.join(folder, "notes.txt"), "");
      return path.join(folder, "notes.txt");
    },
  ],
  [
    "through a plain file",
    (folder) => {
      writeFileSync(path.join(folder, "notes.txt"), "");
      return path.join(folder, "notes.txt/web");
    },
  ],
];

for (const [what, make] of LEADS_TO_NO_REPO) {
  test(`hive space repo --remove <name> says that no card starts when the one link that is left leads ${what}`, (t) => {
    const { a, space, name, old } = twoRepos(t);
    const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-plain-")));
    t.after(() => rmSync(folder, { recursive: true }));
    symlinkSync(make(folder), path.join(space, "repos/other"));
    const { status, stdout, stderr } = hive(a, "space", "repo", name, "--remove", path.basename(old));
    assert.equal(status, 0, stderr);
    assert.equal(
      stdout,
      `Took the repo ${path.basename(old)} out of the space ${name} in ${space}:\n  ${old} → ${a}, removed\nLeft as it is:\n  No card starts in the space ${name} until it has a repo again. To add one: hive space repo "${name}" "<repo's main folder>"\n`,
    );
    assert.deepEqual(readdirSync(path.join(space, "repos")), ["other"]);
  });
}

test("hive space repo --remove <name> also takes out a link that leads nowhere", (t) => {
  const { a, space, name, old } = twoRepos(t);
  const gone = path.join(a, "gone");
  symlinkSync(gone, path.join(space, "repos/broken"));
  const { status, stdout, stderr } = hive(a, "space", "repo", name, "--remove", "broken");
  assert.equal(status, 0, stderr);
  assert.equal(stdout, `Took the repo broken out of the space ${name} in ${space}:\n  repos/broken → ${gone}, removed\n`);
  assert.deepEqual(readdirSync(path.join(space, "repos")), [path.basename(old)]);
});

test("hive space repo --remove <name> --json gives the one link that it removed, or with --dry-run would remove, for a program", (t) => {
  const { a, b, space, name, old } = twoRepos(t);
  symlinkSync(b, path.join(space, "repos/web"));
  for (const dry of [true, false]) {
    const before = spacesAndRepos();
    const { status, stdout, stderr } = hive(a, "space", "repo", name, "--remove", "web", "--json", ...(dry ? ["--dry-run"] : []));
    assert.equal(stderr, "");
    assert.equal(status, 0);
    assert.deepEqual(JSON.parse(stdout), {
      space: name,
      folder: space,
      written: !dry,
      hiveYaml: { removed: [], added: [] },
      links: { made: [], removed: [{ link: "repos/web", to: b }] },
      untouched: [],
    });
    if (dry) assert.deepEqual(spacesAndRepos(), before);
    else assert.deepEqual(readdirSync(path.join(space, "repos")), [path.basename(old)]);
  }
});

/** Each row is what the space's repos has beside the link to A before one is taken out, how it comes about, the name of the link that goes, and what --json then says of the repos that are left. */
const LEFT: [what: string, set: (it: { t: TestContext; a: string; b: string; space: string }) => void, goes: (own: string) => string, says: (own: string) => { noRepoLeft?: true; repoLabels?: string[] }][] = [
  [
    "two other repos",
    ({ t, a, b, space }) => {
      symlinkSync(b, path.join(space, "repos/web"));
      linkSecondRepo(t, space, a);
    },
    () => "web",
    (own) => ({ repoLabels: ["Repo/api", `Repo/${own}`].sort() }),
  ],
  [
    "another repo that is linked twice, whose first link goes",
    ({ b, space }) => ["again", "web"].forEach((name) => symlinkSync(b, path.join(space, "repos", name))),
    () => "again",
    (own) => ({ repoLabels: [`Repo/${own}`, "Repo/web"].sort() }),
  ],
  [
    "two other repos and a link that leads to itself",
    ({ t, a, b, space }) => {
      symlinkSync(b, path.join(space, "repos/web"));
      linkSecondRepo(t, space, a);
      symlinkSync("loop", path.join(space, "repos/loop"));
    },
    () => "web",
    (own) => ({ repoLabels: ["Repo/api", `Repo/${own}`].sort() }),
  ],
  ["a second link to A", ({ a, space }) => symlinkSync(a, path.join(space, "repos/again")), () => "again", () => ({})],
  ["nothing else", () => {}, (own) => own, () => ({ noRepoLeft: true })],
  ["only a link that leads to itself, which may be a repo", ({ space }) => symlinkSync("loop", path.join(space, "repos/loop")), (own) => own, () => ({})],
];

for (const [what, set, goes, says] of LEFT) {
  test(`hive space repo --remove <name> --json says which labels are needed, or that no repo is left, when the space has beside its repo ${what}`, (t) => {
    const it = twoRepos(t);
    const { a, space, name, old } = it;
    const own = path.basename(old);
    set({ t, ...it });
    const { status, stdout, stderr } = hive(a, "space", "repo", name, "--remove", goes(own), "--json");
    assert.equal(status, 0, stderr || stdout);
    const { noRepoLeft, repoLabels, untouched } = JSON.parse(stdout) as { noRepoLeft?: true; repoLabels?: string[]; untouched: string[] };
    assert.deepEqual({ noRepoLeft, repoLabels }, { noRepoLeft: undefined, repoLabels: undefined, ...says(own) });
    assert.ok(!untouched.some((note) => note.includes("Repo/")), "what it says to a person has no word of labels");
  });
}

/** Each row is which repo a watch runs for, if any: the one that the space has, or the one that is put in its place, and whether --remove takes the space's out with none in its place. */
const WATCHES: [runs: null | "old" | "new", remove: boolean][] = [[null, false], ["old", false], ["new", false], ["old", true]];

for (const [runs, remove] of WATCHES) {
  test(`hive space repo${remove ? " --remove" : ""} says that a watch has to be started again when one runs for ${runs === null ? "neither repo" : `the ${runs} repo`}`, (t) => {
    const { a, b, name } = twoRepos(t);
    const watched = runs === "old" ? a : runs === "new" ? b : null;
    if (watched !== null) t.after(lockWatch(watched)!);
    const { status, stdout, stderr } = hive(b, "space", "repo", name, remove ? "--remove" : b, "--json");
    assert.equal(status, 0, stderr);
    const { untouched } = JSON.parse(stdout) as { untouched: string[] };
    assert.deepEqual(untouched, [
      ...(watched === null ? [] : [`A hive watch runs for ${watched} (pid ${process.pid}), started before this change: stop it and start it again, so that it watches the space as it is now.`]),
      ...(remove ? [`No card starts in the space ${name} until it has a repo again. To add one: hive space repo "${name}" "<repo's main folder>"`] : []),
    ]);
  });
}

for (const add of [false, true]) {
  test(`hive space repo${add ? " --add" : ""} --json gives what it wrote, or with --dry-run what it would write, for a program`, (t) => {
    const { a, b, space, name, old } = twoRepos(t);
    for (const dry of [true, false]) {
      const before = spacesAndRepos();
      const { status, stdout, stderr } = hive(b, "space", "repo", name, b, "--json", ...(add ? ["--add"] : []), ...(dry ? ["--dry-run"] : []));
      assert.equal(stderr, "");
      assert.equal(status, 0);
      assert.deepEqual(JSON.parse(stdout), {
        space: name,
        folder: space,
        written: !dry,
        hiveYaml: { removed: [], added: [] },
        links: { made: [{ link: "repos/repo", to: b }], removed: add ? [] : [{ link: old, to: a }] },
        untouched: add ? [labelsNote(name, [[path.basename(old), a], ["repo", b]])] : [],
        ...(add ? { repoLabels: [`Repo/${path.basename(old)}`, "Repo/repo"] } : {}),
      });
      if (dry) assert.deepEqual(spacesAndRepos(), before);
      else assert.deepEqual(readdirSync(path.join(space, "repos")).sort(), add ? [path.basename(old), "repo"] : ["repo"]);
    }
  });
}

test("hive space repo --dry-run says what it would write, and writes nothing, also with --add and --remove", (t) => {
  const { a, b, space, name, old } = twoRepos(t);
  const before = spacesAndRepos();
  const changed = hive(b, "space", "repo", name, b, "--dry-run");
  assert.equal(changed.status, 0, changed.stderr);
  assert.equal(changed.stdout, `The repo of the space ${name} would be changed in ${space}, but --dry-run writes nothing:\n  repos/repo → ${b}\n  ${old} → ${a}, removed\n`);
  const added = hive(b, "space", "repo", name, b, "--add", "--dry-run");
  assert.equal(added.status, 0, added.stderr);
  assert.equal(added.stdout, `A repo would be added to the space ${name} in ${space}, but --dry-run writes nothing:\n  repos/repo → ${b}\nLeft as it is:\n  ${labelsNote(name, [[path.basename(old), a], ["repo", b]])}\n`);
  const removed = hive(b, "space", "repo", name, "--remove", "--dry-run");
  assert.equal(removed.status, 0, removed.stderr);
  assert.ok(removed.stdout.startsWith(`The repo of the space ${name} would be taken out in ${space}, but --dry-run writes nothing:\n  ${old} → ${a}, removed\n`), removed.stdout);
  assert.deepEqual(spacesAndRepos(), before);
  symlinkSync(b, path.join(space, "repos/web"));
  const both = spacesAndRepos();
  const one = hive(b, "space", "repo", name, "--remove", "web", "--dry-run");
  assert.equal(one.status, 0, one.stderr);
  assert.equal(one.stdout, `The repo web of the space ${name} would be taken out in ${space}, but --dry-run writes nothing:\n  repos/web → ${b}, removed\n`);
  assert.deepEqual(spacesAndRepos(), both);
});

/** Links repo B as web in the space's repos, beside A, and gives back the arguments that take `link` out of it. */
function withWeb({ b, space, name }: { b: string; space: string; name: string }, link: string): string[] {
  symlinkSync(b, path.join(space, "repos/web"));
  return [name, "--remove", link];
}

/** What hive says when `link` is no link in the space's repos, which has those of withWeb: why, and both links. */
function noLink(link: string): (it: { a: string; b: string; old: string }) => string {
  return ({ a, b, old }) => `can't be taken out, since "${link}" is the name of no link in its repos.\nThe links in it:\n${[`  ${old} → ${a}`, `  repos/web → ${b}`].sort().join("\n")}`;
}

/** Each row is what is wrong, how it comes about for repo A in the space `name` in `space` and repo B in none, the space and arguments that hive space repo is then given, and what hive says of it, which may name those repos and that space. */
const REPO_REFUSED: [what: string, ask: (t: TestContext, it: { a: string; b: string; space: string; name: string }) => string[], says: string | ((it: { a: string; b: string; name: string; old: string }) => string)][] = [
  ["the space isn't there", (_, { b }) => ["nosuch", b], "there is no such space in"],
  ["the space isn't there, with --remove", () => ["nosuch", "--remove"], "there is no such space in"],
  ["the space's name is empty", (_, { b }) => ["", b], "there is no such space in"],
  ["the space's name starts with a dot", (_, { b }) => [".acme", b], "there is no such space in"],
  ["the space's name is ..", (_, { b }) => ["..", b], "there is no such space in"],
  ["the space's name has a /", (_, { b, name }) => [`${name}/repos`, b], "there is no such space in"],
  ["the folder is missing", (_, { b, name }) => [name, path.join(b, "../nowhere")], "nowhere, which hive space repo names, isn't there"],
  [
    "the folder is a plain folder",
    (t, { name }) => {
      const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-plain-")));
      t.after(() => rmSync(folder, { recursive: true }));
      return [name, folder];
    },
    "is in no git checkout",
  ],
  [
    "the folder is a folder in a checkout",
    (_, { b, name }) => {
      mkdirSync(path.join(b, "sub"));
      return [name, path.join(b, "sub")];
    },
    "is a folder inside the checkout",
  ],
  [
    "the folder is a worktree",
    (_, { b, name }) => {
      const worktree = `${b}-worktree`;
      git(b, "worktree", "add", "--quiet", "-b", "other", worktree);
      return [name, worktree];
    },
    "is a worktree of the repo whose main folder is",
  ],
  ["another space has the repo", (t, { b, name }) => (inSpace(t, b, { name: `${name}-other` }), [name, b]), "already, and no card starts in a repo that is in more than one"],
  [
    "the space's repos holds a folder",
    (_, { b, space, name }) => {
      mkdirSync(path.join(space, "repos/real"));
      return [name, b];
    },
    "are no links, and hive removes only links:\n  ",
  ],
  [
    "the space's repos holds a file, with --remove",
    (_, { space, name }) => {
      writeFileSync(path.join(space, "repos/.DS_Store"), "");
      return [name, "--remove"];
    },
    "repos/.DS_Store\nMove them out of repos",
  ],
  [
    "the space's repos is a link to a folder, with a name to remove",
    (_, { space, name }) => {
      renameSync(path.join(space, "repos"), path.join(space, "elsewhere"));
      symlinkSync(path.join(space, "elsewhere"), path.join(space, "repos"));
      return [name, "--remove", "web"];
    },
    "repos is no folder. Move it out of the way",
  ],
  ["the name to remove is empty", (_, it) => withWeb(it, ""), noLink("")],
  ["the name to remove is a path to a link", (_, it) => withWeb(it, "../repos/web"), noLink("../repos/web")],
  ["the name to remove isn't there", (_, it) => withWeb(it, "nosuch"), noLink("nosuch")],
  [
    "the name to remove is that of a plain file",
    (_, it) => {
      writeFileSync(path.join(it.space, "repos/notes"), "");
      return withWeb(it, "notes");
    },
    noLink("notes"),
  ],
  [
    "there is no folder repos to remove a name from",
    (_, { space, name }) => {
      rmSync(path.join(space, "repos"), { recursive: true });
      return [name, "--remove", "web"];
    },
    "can't be taken out, since \"web\" is the name of no link in its repos.\nThere are no links in it.",
  ],
  [
    "there is no link to remove by name",
    (_, { space, name }) => {
      rmSync(path.join(space, "repos"), { recursive: true });
      mkdirSync(path.join(space, "repos"));
      return [name, "--remove", "web"];
    },
    "can't be taken out, since \"web\" is the name of no link in its repos.\nThere are no links in it.",
  ],
  [
    "the space has the repo already, with --add",
    (_, { b, space, name }) => {
      symlinkSync(b, path.join(space, "repos/repo")); // Its name is taken too, and that isn't what is wrong.
      return [name, b, "--add"];
    },
    ({ b, name }) => `The repo of the space ${name} can't be changed, since the space ${name} has the repo ${b} already, as repos/repo`,
  ],
  ["the space has the repo already, under another name than its folder's, with --add", (_, { a, name }) => [name, a, "--add"], ({ a, name, old }) => `The repo of the space ${name} can't be changed, since the space ${name} has the repo ${a} already, as ${old}`],
  [
    "another repo of the space has the name, with --add",
    (t, { b, space, name }) => {
      const alias = path.join(path.dirname(b), "alias"); // hive names the repo's main folder, and not this link to it.
      symlinkSync(b, alias);
      symlinkSync(alias, path.join(space, "repos/repo"));
      return [name, clonedRepo(t, { space: false }).checkout, "--add"];
    },
    ({ b, name }) => `The repo of the space ${name} can't be changed, since the space ${name} has a repo named repo already, which is ${b}. A repo is named after its folder, so rename one of the two folders.`,
  ],
  [
    "a link that leads nowhere has the name, with --add",
    (_, { a, b, space, name }) => {
      symlinkSync(path.join(a, "gone"), path.join(space, "repos/repo"));
      return [name, b, "--add"];
    },
    ({ a, name }) => `The repo of the space ${name} can't be changed, since the space ${name} has a repo named repo already, which is ${a}/gone. A repo is named after its folder, so rename one of the two folders.`,
  ],
  [
    "a link to a folder in no checkout has the name, with --add",
    (_, { a, b, space, name }) => {
      symlinkSync(path.dirname(a), path.join(space, "repos/repo"));
      return [name, b, "--add"];
    },
    ({ a, name }) => `The repo of the space ${name} can't be changed, since the space ${name} has a repo named repo already, which is ${path.dirname(a)}. A repo is named after its folder, so rename one of the two folders.`,
  ],
  ["another space has the repo, with --add", (t, { b, name }) => (inSpace(t, b, { name: `${name}-other` }), [name, b, "--add"]), "already, and no card starts in a repo that is in more than one"],
  [
    "the space's repos holds a folder, with --add",
    (_, { b, space, name }) => {
      mkdirSync(path.join(space, "repos/real"));
      return [name, b, "--add"];
    },
    "are no links, and hive removes only links:\n  ",
  ],
];

for (const [what, ask, given] of REPO_REFUSED) {
  test(`when ${what}, hive space repo says why, with exit 1, and changes nothing, also with --json`, (t) => {
    const it = twoRepos(t);
    const args = ask(t, it);
    const says = typeof given === "string" ? given : given(it);
    const before = spacesAndRepos();
    const plain = hive(it.b, "space", "repo", ...args);
    assert.equal(plain.status, 1, plain.stderr);
    assert.equal(plain.stdout, "");
    assert.ok(plain.stderr.includes(says), `${says} is in ${plain.stderr}`);
    const json = hive(it.b, "space", "repo", ...args, "--json");
    assert.equal(json.status, 1, json.stderr);
    assert.equal(json.stderr, "");
    const { refused } = JSON.parse(json.stdout) as { refused: string };
    assert.ok(refused.includes(says), `${says} is in ${refused}`);
    assert.deepEqual(spacesAndRepos(), before);
  });
}

/** Each row is what can't be read or written to, which folder is shut for it, and with what mode, for the space `name` in `space` with repo A, and repo B in none, what follows the space in hive space repo, and what hive says of it, up to the path that it couldn't read. */
const REPO_UNREAD: [what: string, shut: (t: TestContext, space: string) => string, mode: number, args: (it: { b: string; old: string }) => string[], says: (space: string) => string][] = [
  ["the space's repos can't be read, with a name to remove", (_, space) => path.join(space, "repos"), 0o000, () => ["--remove", "web"], (space) => `can't be taken out, since hive can't read ${space}/repos: EACCES: permission denied, `],
  ["the space's repos can't be read, with --remove", (_, space) => path.join(space, "repos"), 0o000, () => ["--remove"], (space) => `can't be taken out, since hive can't read ${space}/repos: EACCES: permission denied, `],
  ["the space's repos can't be read, with a new repo", (_, space) => path.join(space, "repos"), 0o000, ({ b }) => [b], (space) => `can't be changed, since hive can't read ${space}/repos: EACCES: permission denied, `],
  ["another space has a link into a folder that can't be read, with a new repo", (t) => linkedOutside(t, ownSpaceFolder(clonedRepo(t).checkout)).folder, 0o000, ({ b }) => [b], () => "can't be changed, since hive can't read the other spaces, so it can't tell whether one of them has the repo already: EACCES: permission denied, "],
  ["the space's repos can't be written to, with a name to remove", (_, space) => path.join(space, "repos"), 0o555, ({ old }) => ["--remove", path.basename(old)], (space) => `can't be taken out, since hive can't write to ${space}/repos: EACCES: permission denied, `],
  ["the space's repos can't be written to, with --remove", (_, space) => path.join(space, "repos"), 0o555, () => ["--remove"], (space) => `can't be taken out, since hive can't write to ${space}/repos: EACCES: permission denied, `],
  ["the space's repos can't be written to, with a new repo", (_, space) => path.join(space, "repos"), 0o555, ({ b }) => [b], (space) => `can't be changed, since hive can't write to ${space}/repos: EACCES: permission denied, `],
  ["the space's repos can't be written to, with --add and --dry-run", (_, space) => path.join(space, "repos"), 0o555, ({ b }) => [b, "--add", "--dry-run"], (space) => `can't be changed, since hive can't write to ${space}/repos: EACCES: permission denied, `],
  [
    "the space has no repos and can't be written to, with a new repo",
    (_, space) => {
      rmSync(path.join(space, "repos"), { recursive: true });
      return space;
    },
    0o555,
    ({ b }) => [b],
    (space) => `can't be changed, since hive can't write to ${space}: EACCES: permission denied, `,
  ],
  ["the space's repos can be listed, but not what is in it read", (_, space) => path.join(space, "repos"), 0o444, () => ["--remove", "web"], (space) => `can't be taken out, since hive can't read ${space}/repos: EACCES: permission denied, `],
  ["the space's folder can't be read", (_, space) => space, 0o000, () => ["--remove", "web"], (space) => `can't be taken out, since hive can't read ${space}/repos: EACCES: permission denied, `],
  ["the folder of all the spaces can't be read", () => SPACES, 0o000, () => ["--remove", "web"], (space) => `can't be taken out, since hive can't read ${space}: EACCES: permission denied, `],
];

for (const [what, shut, mode, argsOf, saysOf] of REPO_UNREAD) {
  test(`when ${what}, hive space repo says why, with exit 1, and changes nothing, also with --json`, (t) => {
    const it = twoRepos(t);
    const folder = shut(t, it.space);
    const [args, says] = [["space", "repo", it.name, ...argsOf(it)], saysOf(it.space)];
    const before = spacesAndRepos();
    chmodSync(folder, mode);
    try {
      const plain = hive(it.b, ...args);
      assert.deepEqual([plain.status, plain.stdout], [1, ""], plain.stderr);
      assert.ok(plain.stderr.startsWith(`The repo of the space ${it.name} ${says}`), `${says} is in ${plain.stderr}`);
      const json = hive(it.b, ...args, "--json");
      assert.deepEqual([json.status, json.stderr], [1, ""]);
      const { refused } = JSON.parse(json.stdout) as { refused: string };
      assert.ok(refused.startsWith(`The repo of the space ${it.name} ${says}`), `${says} is in ${refused}`);
      assert.ok(!refused.includes("\n"), refused);
    } finally {
      chmodSync(folder, 0o755); // So that it can be cleared away.
    }
    assert.deepEqual(spacesAndRepos(), before);
  });
}

test("hive space repo --remove goes on when there is no link to take out of a repos that can't be written to", (t) => {
  const { a, space, name, old } = twoRepos(t);
  rmSync(path.join(space, old));
  chmodSync(path.join(space, "repos"), 0o555);
  try {
    const { status, stdout, stderr } = hive(a, "space", "repo", name, "--remove", "--json");
    assert.equal(status, 0, stderr || stdout);
    assert.deepEqual((JSON.parse(stdout) as { links: unknown }).links, { made: [], removed: [] });
  } finally {
    chmodSync(path.join(space, "repos"), 0o755);
  }
});
