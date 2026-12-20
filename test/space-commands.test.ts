import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { factoryOf } from "../src/space.ts";
import { git, lockWatch } from "../src/store.ts";
import { clonedHive, clonedRepo, inSpace, ownSpaceFolder } from "./fake-claude.ts";
import { FACTORY, hive } from "./fake-cli.ts";
import "./leftovers.ts";

const SPACES = path.join(homedir(), ".hive/spaces");

/** A repo in no space, and the name of a space for it that no other test uses, which is taken away after the test. */
function newRepo(t: TestContext): { checkout: string; name: string } {
  const { checkout } = clonedRepo(t, { space: false });
  const name = `new-${path.basename(path.dirname(checkout))}`;
  t.after(() => rmSync(path.join(SPACES, name), { recursive: true, force: true }));
  return { checkout, name };
}

/** The spaces there are, each with the text of its hive.yaml. */
function spaces(): Record<string, string | null> {
  const names = existsSync(SPACES) ? readdirSync(SPACES).sort() : [];
  return Object.fromEntries(names.map((name) => [name, existsSync(path.join(SPACES, name, "hive.yaml")) ? readFileSync(path.join(SPACES, name, "hive.yaml"), "utf8") : null]));
}

/** Each row is the factory that hive space new is given, if any, and the line of hive.yaml that it then writes. */
const MAKES: [given: string[], line: string][] = [
  [[], "factory: hive:default"],
  [["--factory", "default"], "factory: default"],
];

for (const [given, line] of MAKES) {
  test(`hive space new${given.length === 0 ? " with no factory" : ` ${given.join(" ")}`} makes the space, with ${line} and a link to the repo, and cards of the repo go through it`, (t) => {
    const { checkout, name } = newRepo(t);
    const { status, stdout, stderr } = hive(checkout, "space", "new", name, "--repo", checkout, ...given);
    assert.equal(stderr, "");
    assert.equal(status, 0);
    const folder = path.join(SPACES, name);
    assert.ok(stdout.startsWith(`Made the space ${name} in ${folder}:\n  hive.yaml:\n    + ${line}\n  repos/repo → ${checkout}\n`), stdout);
    assert.equal(readFileSync(path.join(folder, "hive.yaml"), "utf8"), `${line}\n`);
    assert.equal(readlinkSync(path.join(folder, "repos/repo")), checkout);
    assert.deepEqual(readdirSync(SPACES).filter((one) => one.startsWith(".")), [], "no half-made space is left");
    const listed = JSON.parse(hive(checkout, "factories", "--json").stdout) as { spaces: { name: string; uses?: { called: string } }[] };
    assert.equal(listed.spaces.find((space) => space.name === name)?.uses?.called, "hive's factory default");
    assert.equal(factoryOf(checkout), FACTORY);
  });
}

test("hive space new --dry-run says what it would write, and writes nothing", (t) => {
  const { checkout, name } = newRepo(t);
  const before = spaces();
  const { status, stdout, stderr } = hive(checkout, "space", "new", name, "--repo", checkout, "--dry-run");
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.ok(stdout.startsWith(`The space ${name} would be made in ${path.join(SPACES, name)}, but --dry-run writes nothing:\n  hive.yaml:\n    + factory: hive:default\n  repos/repo → ${checkout}\n`), stdout);
  assert.deepEqual(spaces(), before);
});

test("hive space new --json gives what it wrote, or with --dry-run what it would write, for a program", (t) => {
  const { checkout, name } = newRepo(t);
  const expected = (written: boolean) => ({
    space: name,
    folder: path.join(SPACES, name),
    written,
    hiveYaml: { removed: [], added: ["factory: hive:default"] },
    links: { made: [{ link: "repos/repo", to: checkout }], removed: [] },
    untouched: [`The label Space/${name} isn't made in Linear here. A hive watch of the repo makes it, in the team that the repo's hive.yaml names in issues, and an issue in Todo needs it to start.`],
  });
  for (const dry of [true, false]) {
    const { status, stdout, stderr } = hive(checkout, "space", "new", name, "--repo", checkout, "--json", ...(dry ? ["--dry-run"] : []));
    assert.equal(stderr, "");
    assert.equal(status, 0);
    assert.deepEqual(JSON.parse(stdout), expected(!dry));
    assert.equal(existsSync(path.join(SPACES, name)), !dry);
  }
});

/** How a refusal is set up: the name and the --repo and other arguments that hive space new is given, and the hive that runs it when not this one. */
type Asked = { name: string; args: string[]; cli?: string };

/** Each row is what is wrong, how it comes about for a repo in no space in `checkout`, and what hive says of it. */
const REFUSED: [what: string, ask: (t: TestContext, checkout: string) => Asked, says: string][] = [
  ["the name is taken", (t, checkout) => ({ name: path.basename(inSpace(t, clonedRepo(t, { space: false }).checkout, { name: "taken" })), args: ["--repo", checkout] }), `${SPACES}/taken is there already`],
  ["the name is taken, with --dry-run", (t, checkout) => ({ name: path.basename(inSpace(t, clonedRepo(t, { space: false }).checkout, { name: "taken" })), args: ["--repo", checkout, "--dry-run"] }), `${SPACES}/taken is there already`],
  ["the name is empty", (_, checkout) => ({ name: "", args: ["--repo", checkout] }), "a space needs a name"],
  ["the name starts with a dot", (_, checkout) => ({ name: ".acme", args: ["--repo", checkout] }), "whose names start with a dot"],
  ["the name is ..", (_, checkout) => ({ name: "..", args: ["--repo", checkout] }), "whose names start with a dot"],
  ["the name has a /", (_, checkout) => ({ name: "a/b", args: ["--repo", checkout] }), "the name of one folder"],
  ["the repo's folder is missing", (_, checkout) => ({ name: "acme", args: ["--repo", path.join(checkout, "../nowhere")] }), "nowhere, which --repo names, isn't there"],
  [
    "the repo's folder is a plain folder",
    (t) => {
      const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-plain-")));
      t.after(() => rmSync(folder, { recursive: true }));
      return { name: "acme", args: ["--repo", folder] };
    },
    "is in no git checkout",
  ],
  [
    "the repo's folder is a folder in a checkout",
    (_, checkout) => {
      mkdirSync(path.join(checkout, "sub"));
      return { name: "acme", args: ["--repo", path.join(checkout, "sub")] };
    },
    "is a folder inside the checkout",
  ],
  [
    "the repo's folder is a worktree",
    (_, checkout) => {
      const worktree = `${checkout}-worktree`;
      git(checkout, "worktree", "add", "--quiet", "-b", "other", worktree);
      return { name: "acme", args: ["--repo", worktree] };
    },
    "is a worktree of the repo whose main folder is",
  ],
  ["another space has the repo", (t, checkout) => (inSpace(t, checkout, { name: "other" }), { name: "acme", args: ["--repo", checkout] }), "is in the space other already"],
  ["neither the space nor hive has the factory", (_, checkout) => ({ name: "acme", args: ["--repo", checkout, "--factory", "defualt"] }), "names the factory defualt, which neither the space nor hive has"],
  ["the new space has no factories of its own", (_, checkout) => ({ name: "acme", args: ["--repo", checkout, "--factory", "space:default"] }), "the space has no factory default"],
  ["hive ships no factory of that name", (_, checkout) => ({ name: "acme", args: ["--repo", checkout, "--factory", "hive:nosuch"] }), "hive ships no factory nosuch"],
  ["the factory has another prefix", (_, checkout) => ({ name: "acme", args: ["--repo", checkout, "--factory", "acme:small"] }), "acme: is no prefix that hive knows"],
  [
    "the factory can't be used",
    (t, checkout) => {
      const copy = clonedHive(t).checkout;
      writeFileSync(path.join(copy, "factories/default/factory.yaml"), "name: [default");
      return { name: "acme", args: ["--repo", checkout], cli: path.join(copy, "src/cli.ts") };
    },
    "hive's factory default, which --factory names, can't be used:\n- factory.yaml: ",
  ],
];

for (const [what, ask, says] of REFUSED) {
  test(`when ${what}, hive space new says why, with exit 1, and writes nothing, also with --json`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const { name, args, cli } = ask(t, checkout);
    t.after(() => rmSync(path.join(SPACES, "acme"), { recursive: true, force: true }));
    const before = spaces();
    const run = (...more: string[]) =>
      cli === undefined ? hive(checkout, "space", "new", name, ...args, ...more) : spawnSync(process.execPath, [cli, "space", "new", name, ...args, ...more], { cwd: checkout, encoding: "utf8" });
    const plain = run();
    assert.equal(plain.status, 1, plain.stderr);
    assert.equal(plain.stdout, "");
    assert.ok(plain.stderr.includes(says), `${says} is in ${plain.stderr}`);
    const json = run("--json");
    assert.equal(json.status, 1, json.stderr);
    assert.equal(json.stderr, "");
    const { refused } = JSON.parse(json.stdout) as { refused: string };
    assert.ok(refused.includes(says), `${says} is in ${refused}`);
    assert.deepEqual(spaces(), before);
  });
}

test("hive space with arguments that it can't take gives the usage, with exit 2", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const before = spaces();
  for (const args of [["space"], ["space", "nope"], ["space", "new"], ["space", "new", "acme"], ["space", "new", "acme", "--repo", checkout, "--bogus"], ["space", "new", "acme", "more", "--repo", checkout], ["space", "new", "acme", "--repo"], ["space", "repo"], ["space", "repo", "acme"], ["space", "repo", "acme", checkout, "--remove"], ["space", "repo", "acme", checkout, "more"], ["space", "repo", "acme", checkout, "--bogus"], ["space", "repo", "--remove"]]) {
    const { status, stderr } = hive(checkout, ...args);
    assert.equal(status, 2, args.join(" "));
    assert.match(stderr, /^Usage:\n/);
  }
  assert.deepEqual(spaces(), before);
});

/** The spaces there are, each with the text of its hive.yaml and what is in its repos, each link with where it leads. */
function spacesAndRepos(): Record<string, { yaml: string | null; repos: Record<string, string> | null }> {
  return Object.fromEntries(
    Object.entries(spaces()).map(([name, yaml]) => {
      const repos = path.join(SPACES, name, "repos");
      const entries = existsSync(repos) ? Object.fromEntries(readdirSync(repos).sort().map((one) => [one, lstatSync(path.join(repos, one)).isSymbolicLink() ? readlinkSync(path.join(repos, one)) : "(no link)"])) : null;
      return [name, { yaml, repos: entries }];
    }),
  );
}

/** A repo A in a space of its own, and a repo B in no space. */
function twoRepos(t: TestContext): { a: string; b: string; space: string; name: string; old: string } {
  const a = clonedRepo(t).checkout;
  const b = clonedRepo(t, { space: false }).checkout;
  const space = ownSpaceFolder(a);
  return { a, b, space, name: path.basename(space), old: `repos/${path.basename(path.dirname(a))}` };
}

test("hive space repo puts the new repo in place of the space's links, and hive then acts on it from the space's folder", (t) => {
  const { a, b, space, name, old } = twoRepos(t);
  symlinkSync(path.join(a, "gone"), path.join(space, "repos/broken"));
  const { status, stdout, stderr } = hive(b, "space", "repo", name, b);
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.equal(stdout, `Changed the repo of the space ${name} in ${space}:\n  repos/repo → ${b}\n  repos/broken → ${path.join(a, "gone")}, removed\n  ${old} → ${a}, removed\n`);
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
  assert.equal(factoryOf(b), FACTORY);
});

test("hive space repo makes the space's repos when it has none", (t) => {
  const { b, space, name } = twoRepos(t);
  rmSync(path.join(space, "repos"), { recursive: true });
  const { status, stdout, stderr } = hive(b, "space", "repo", name, b);
  assert.equal(status, 0, stderr);
  assert.equal(stdout, `Changed the repo of the space ${name} in ${space}:\n  repos/repo → ${b}\n`);
  assert.equal(readlinkSync(path.join(space, "repos/repo")), b);
});

test("hive space repo --remove takes the links out, and says that no card starts until the space has a repo again", (t) => {
  const { a, space, name, old } = twoRepos(t);
  const { status, stdout, stderr } = hive(a, "space", "repo", name, "--remove");
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.equal(
    stdout,
    `Took the repo out of the space ${name} in ${space}:\n  ${old} → ${a}, removed\nLeft as it is:\n  No card starts in the space ${name} until it has a repo again. To add one: hive space repo "${name}" "<repo's main folder>"\n`,
  );
  assert.deepEqual(readdirSync(path.join(space, "repos")), []);
  assert.equal(readFileSync(path.join(space, "hive.yaml"), "utf8"), "factory: default\n");
  assert.ok(existsSync(a));
});

/** Each row is which repo a watch runs for, if any: the one that the space has, or the one that is put in its place. */
const WATCHES: (null | "old" | "new")[] = [null, "old", "new"];

for (const runs of WATCHES) {
  test(`hive space repo says that a watch has to be started again when one runs for ${runs === null ? "neither repo" : `the ${runs} repo`}`, (t) => {
    const { a, b, name } = twoRepos(t);
    const watched = runs === "old" ? a : runs === "new" ? b : null;
    if (watched !== null) t.after(lockWatch(watched)!);
    const { status, stdout, stderr } = hive(b, "space", "repo", name, b, "--json");
    assert.equal(status, 0, stderr);
    const { untouched } = JSON.parse(stdout) as { untouched: string[] };
    assert.deepEqual(untouched, watched === null ? [] : [`A hive watch runs for ${watched} (pid ${process.pid}), started before this change: stop it and start it again, so that it watches the space as it is now.`]);
  });
}

test("hive space repo --json gives what it wrote, or with --dry-run what it would write, for a program", (t) => {
  const { a, b, space, name, old } = twoRepos(t);
  for (const dry of [true, false]) {
    const before = spacesAndRepos();
    const { status, stdout, stderr } = hive(b, "space", "repo", name, b, "--json", ...(dry ? ["--dry-run"] : []));
    assert.equal(stderr, "");
    assert.equal(status, 0);
    assert.deepEqual(JSON.parse(stdout), {
      space: name,
      folder: space,
      written: !dry,
      hiveYaml: { removed: [], added: [] },
      links: { made: [{ link: "repos/repo", to: b }], removed: [{ link: old, to: a }] },
      untouched: [],
    });
    if (dry) assert.deepEqual(spacesAndRepos(), before);
    else assert.deepEqual(readdirSync(path.join(space, "repos")), ["repo"]);
  }
});

test("hive space repo --dry-run says what it would write, and writes nothing, also with --remove", (t) => {
  const { a, b, space, name, old } = twoRepos(t);
  const before = spacesAndRepos();
  const changed = hive(b, "space", "repo", name, b, "--dry-run");
  assert.equal(changed.status, 0, changed.stderr);
  assert.equal(changed.stdout, `The repo of the space ${name} would be changed in ${space}, but --dry-run writes nothing:\n  repos/repo → ${b}\n  ${old} → ${a}, removed\n`);
  const removed = hive(b, "space", "repo", name, "--remove", "--dry-run");
  assert.equal(removed.status, 0, removed.stderr);
  assert.ok(removed.stdout.startsWith(`The repo of the space ${name} would be taken out in ${space}, but --dry-run writes nothing:\n  ${old} → ${a}, removed\n`), removed.stdout);
  assert.deepEqual(spacesAndRepos(), before);
});

/** Each row is what is wrong, how it comes about for repo A in the space `name` in `space` and repo B in none, the space and arguments that hive space repo is then given, and what hive says of it. */
const REPO_REFUSED: [what: string, ask: (t: TestContext, it: { a: string; b: string; space: string; name: string }) => string[], says: string][] = [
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
];

for (const [what, ask, says] of REPO_REFUSED) {
  test(`when ${what}, hive space repo says why, with exit 1, and changes nothing, also with --json`, (t) => {
    const it = twoRepos(t);
    const args = ask(t, it);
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
