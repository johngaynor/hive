import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { factoryOf } from "../src/space.ts";
import { git } from "../src/store.ts";
import { clonedHive, clonedRepo, inSpace } from "./fake-claude.ts";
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
  for (const args of [["space"], ["space", "nope"], ["space", "new"], ["space", "new", "acme"], ["space", "new", "acme", "--repo", checkout, "--bogus"], ["space", "new", "acme", "more", "--repo", checkout], ["space", "new", "acme", "--repo"]]) {
    const { status, stderr } = hive(checkout, ...args);
    assert.equal(status, 2, args.join(" "));
    assert.match(stderr, /^Usage:\n/);
  }
  assert.deepEqual(spaces(), before);
});
