// Starts hive: space, factories, watching
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { expanded } from "../../src/factory/expand.ts";
import { readFactory } from "../../src/factory/factory.ts";
import { factoryOf } from "../../src/space/space.ts";
import { git } from "../../src/git/git.ts";
import { readRun, saveRun } from "../../src/card/run-file.ts";
import { lockWatch } from "../../src/watch/file.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { DEFAULT, clonedHive, clonedRepo, inSpace, linearInTurn, linkSecondRepo, newRun, ownSpaceFolder, setEnv } from "../fake-claude.ts";
import { hive } from "../fake-cli.ts";
import { sharedDefault, strict } from "../factory/imports-shared.ts";
import "../leftovers.ts";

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
    const listed = JSON.parse(hive(checkout, "factories", "--json").stdout) as { spaces: { name: string; uses?: { called: string }; factories: { graph?: { steps: object[] } }[] }[] };
    assert.equal(listed.spaces.find((space) => space.name === name)?.uses?.called, "hive's factory default");
    const steps = listed.spaces.flatMap((space) => space.factories.flatMap((factory) => factory.graph?.steps ?? []));
    assert.ok(steps.length > 0 && steps.every((step) => "may" in step && !("push" in step)), "each step of a graph says what its agent may do, and none whether it may push");
    assert.equal(factoryOf(checkout), DEFAULT);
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

/** The main folder of another repo in no space, whose folder is called `called`. */
function repoCalled(t: TestContext, called: string): string {
  const { checkout } = clonedRepo(t, { space: false });
  const folder = path.join(path.dirname(checkout), called);
  if (folder !== checkout) renameSync(checkout, folder);
  return folder;
}

test("hive space new with --repo twice makes the space with a link to each repo, and says which labels its issues need", (t) => {
  const { checkout, name } = newRepo(t);
  const web = repoCalled(t, "web");
  const { status, stdout, stderr } = hive(checkout, "space", "new", name, "--repo", web, "--repo", checkout);
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.equal(
    stdout,
    `Made the space ${name} in ${path.join(SPACES, name)}:\n  hive.yaml:\n    + factory: hive:default\n  repos/web → ${web}\n  repos/repo → ${checkout}\nLeft as it is:\n  ${spaceLabelNote(name)}\n  ${labelsNote(name, [["repo", checkout], ["web", web]])}\n`,
  );
  assert.deepEqual(spacesAndRepos()[name], { yaml: "factory: hive:default\n", repos: { repo: checkout, web } });
  assert.deepEqual(readdirSync(SPACES).filter((one) => one.startsWith(".")), [], "no half-made space is left");
});

test("hive space new with --repo twice and --dry-run says what it would write, and writes nothing, and --json gives both links for a program", (t) => {
  const { checkout, name } = newRepo(t);
  const web = repoCalled(t, "web");
  const before = spaces();
  const folder = path.join(SPACES, name);
  const untouched = [spaceLabelNote(name), labelsNote(name, [["repo", checkout], ["web", web]])];
  const run = (...more: string[]) => {
    const { status, stdout, stderr } = hive(checkout, "space", "new", name, "--repo", web, "--repo", checkout, ...more);
    assert.equal(stderr, "");
    assert.equal(status, 0);
    return stdout;
  };
  assert.equal(run("--dry-run"), `The space ${name} would be made in ${folder}, but --dry-run writes nothing:\n  hive.yaml:\n    + factory: hive:default\n  repos/web → ${web}\n  repos/repo → ${checkout}\nLeft as it is:\n${untouched.map((note) => `  ${note}\n`).join("")}`);
  assert.deepEqual(spaces(), before);
  const expected = (written: boolean) => ({
    space: name,
    folder,
    written,
    hiveYaml: { removed: [], added: ["factory: hive:default"] },
    links: { made: [{ link: "repos/web", to: web }, { link: "repos/repo", to: checkout }], removed: [] },
    untouched,
  });
  assert.deepEqual(JSON.parse(run("--json", "--dry-run")), expected(false));
  assert.deepEqual(spaces(), before);
  assert.deepEqual(JSON.parse(run("--json")), expected(true));
  assert.deepEqual(spacesAndRepos()[name]?.repos, { repo: checkout, web });
});

/** What hive space new says of the label Space/<name>, for a space with several repos. */
function spaceLabelNote(name: string): string {
  return `The label Space/${name} isn't made in Linear here. A hive watch of each repo makes it, in the team that the repo's hive.yaml names in issues, and an issue in Todo needs it to start.`;
}

/** How a refusal is set up: the name and the --repo and other arguments that hive space new is given, and the hive that runs it when not this one. */
type Asked = { name: string; args: string[]; cli?: string };

/** What hive space new says of a second repo whose folder is called `called`, when the repo in `first` has that name already. */
const nameTaken = (called: string, first: string) => `The space acme can't be made, since the space acme has a repo named ${called} already, which is ${first}. A repo is named after its folder, so rename one of the two folders.`;

/** Whether the disk takes two names that differ only in capitals for one, as most Macs' do. */
const CAPITALS_CLASH = existsSync(homedir().toUpperCase());

/** Each row is what is wrong, how it comes about for a repo in no space in `checkout`, and what hive says of it, which may name that repo. */
const REFUSED: [what: string, ask: (t: TestContext, checkout: string) => Asked, says: string | ((checkout: string) => string)][] = [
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
  ["the second repo's folder is a plain folder", (_, checkout) => ({ name: "acme", args: ["--repo", checkout, "--repo", path.dirname(checkout)] }), "is in no git checkout"],
  [
    "another space has the second repo",
    (t, checkout) => {
      const web = repoCalled(t, "web");
      inSpace(t, web, { name: "other" });
      return { name: "acme", args: ["--repo", checkout, "--repo", web] };
    },
    "is in the space other already",
  ],
  ["the second repo is the first again", (_, checkout) => ({ name: "acme", args: ["--repo", checkout, "--repo", checkout] }), (checkout) => `The space acme can't be made, since the repo ${checkout} is named twice`],
  [
    "the second repo is a link to the first",
    (_, checkout) => {
      const alias = path.join(path.dirname(checkout), "alias");
      symlinkSync(checkout, alias);
      return { name: "acme", args: ["--repo", checkout, "--repo", alias] };
    },
    (checkout) => `The space acme can't be made, since the repo ${checkout} is named twice`,
  ],
  ["the second repo's folder has the first one's name", (t, checkout) => ({ name: "acme", args: ["--repo", checkout, "--repo", repoCalled(t, "repo")] }), (checkout) => nameTaken("repo", checkout)],
  ...(CAPITALS_CLASH
    ? ([["the second repo's folder has the first one's name in capitals, on a disk that takes them for one", (t, checkout) => ({ name: "acme", args: ["--repo", checkout, "--repo", repoCalled(t, "REPO")] }), (checkout) => nameTaken("REPO", checkout)]] satisfies typeof REFUSED)
    : []),
  ["neither the space nor hive has the factory", (_, checkout) => ({ name: "acme",args: ["--repo", checkout, "--factory", "defualt"] }), "names the factory defualt, which neither the space nor hive has"],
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

for (const [what, ask, given] of REFUSED) {
  test(`when ${what}, hive space new says why, with exit 1, and writes nothing, also with --json`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const { name, args, cli } = ask(t, checkout);
    const says = typeof given === "string" ? given : given(checkout);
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

/** What hive space factory says of the cards that are under way, once it has set `factory`. */
const underWay = (factory: string) => `Cards under way keep the factory that they started with. Only the cards that start from now on go through ${factory}.`;

test("hive space factory sets the factory in hive.yaml, and keeps its comments and other keys as they were", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: "# our space\nfactory: default\nissues: LAB # the team\n" });
  const { status, stdout, stderr } = hive(checkout, "space", "factory", "acme", "hive:default");
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.equal(stdout, `Set the factory of the space acme in ${space}:\n  hive.yaml:\n    - factory: default\n    + factory: hive:default\nLeft as it is:\n  ${underWay("hive:default")}\n`);
  assert.equal(readFileSync(path.join(space, "hive.yaml"), "utf8"), "# our space\nfactory: hive:default\nissues: LAB # the team\n");
  assert.equal(factoryOf(checkout), DEFAULT);
});

test("hive space factory gives a space with no hive.yaml one, with the factory", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: null });
  const { status, stdout, stderr } = hive(checkout, "space", "factory", "acme", "default");
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.ok(stdout.startsWith(`Set the factory of the space acme in ${space}:\n  hive.yaml:\n    + factory: default\n`), stdout);
  assert.equal(readFileSync(path.join(space, "hive.yaml"), "utf8"), "factory: default\n");
  assert.equal(factoryOf(checkout), DEFAULT);
});

test("hive space factory --dry-run says what it would write, and writes nothing, and --json gives it for a program", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { factories: ["small"] });
  const before = spaces();
  const dry = hive(checkout, "space", "factory", "acme", "space:small", "--dry-run");
  assert.equal(dry.stderr, "");
  assert.equal(dry.status, 0);
  assert.ok(dry.stdout.startsWith(`The factory of the space acme would be set in ${space}, but --dry-run writes nothing:\n  hive.yaml:\n    - factory: default\n    + factory: space:small\n`), dry.stdout);
  assert.deepEqual(spaces(), before);
  const expected = (written: boolean) => ({
    space: "acme",
    folder: space,
    written,
    hiveYaml: { removed: ["factory: default"], added: ["factory: space:small"] },
    links: { made: [], removed: [] },
    untouched: [underWay("space:small")],
  });
  for (const dryRun of [true, false]) {
    const { status, stdout, stderr } = hive(checkout, "space", "factory", "acme", "space:small", "--json", ...(dryRun ? ["--dry-run"] : []));
    assert.equal(stderr, "");
    assert.equal(status, 0);
    assert.deepEqual(JSON.parse(stdout), expected(!dryRun));
    assert.equal(readFileSync(path.join(space, "hive.yaml"), "utf8"), dryRun ? "factory: default\n" : "factory: space:small\n");
  }
});

/** Each row is what is wrong, how it comes about for the space acme of the repo in `checkout`, as the space and factory that hive space factory is given, and what hive says of it. */
const REFUSED_FACTORY: [what: string, ask: (t: TestContext, checkout: string) => [space: string, factory: string], says: string[]][] = [
  ["the space isn't there", (t, checkout) => (inSpace(t, checkout), ["nosuch", "default"]), [`The space nosuch isn't there`, "The spaces there are: acme"]],
  ["the space's name has a /", (t, checkout) => (inSpace(t, checkout), ["acme/repos", "default"]), ["the name of one folder"]],
  ["the space's name starts with a dot", (t, checkout) => (inSpace(t, checkout), [".acme", "default"]), ["whose names start with a dot"]],
  ["neither the space nor hive has the factory", (t, checkout) => (inSpace(t, checkout), ["acme", "nosuch"]), ["names the factory nosuch, which neither the space nor hive has", "The space's own factories, in ", "The factories that hive ships: "]],
  ["the space has no factory of that name", (t, checkout) => (inSpace(t, checkout), ["acme", "space:nosuch"]), ["the space has no factory nosuch"]],
  ["hive ships no factory of that name", (t, checkout) => (inSpace(t, checkout), ["acme", "hive:nosuch"]), ["hive ships no factory nosuch"]],
  ["the factory has another prefix", (t, checkout) => (inSpace(t, checkout), ["acme", "acme:small"]), ["acme: is no prefix that hive knows"]],
  [
    "the space's own factory can't be used",
    (t, checkout) => {
      const space = inSpace(t, checkout, { factories: ["broken"] });
      writeFileSync(path.join(space, "factories/broken/factory.yaml"), "name: [x");
      return ["acme", "space:broken"];
    },
    ["the space acme's factory broken, which it names, can't be used:\n- factory.yaml: "],
  ],
  [
    "the space's own factory has an import with a problem",
    (t, checkout) => {
      strict(path.join(inSpace(t, checkout), "factories/broken"), "main");
      return ["acme", "space:broken"];
    },
    ["the space acme's factory broken, which it names, can't be used:\n- imports/base.yaml: its source names \"main\", and hive fetches only a commit by its 40-character SHA, as in owner/repo@<sha>"],
  ],
  ["hive.yaml isn't YAML", (t, checkout) => (inSpace(t, checkout, { file: "factory: [default\n" }), ["acme", "default"]), ["hive.yaml isn't YAML", "Put it right by hand"]],
  ["hive.yaml is a list", (t, checkout) => (inSpace(t, checkout, { file: "- a list\n" }), ["acme", "default"]), ["hive.yaml isn't a mapping of keys to values", "Put it right by hand"]],
];

for (const [what, ask, says] of REFUSED_FACTORY) {
  test(`when ${what}, hive space factory says why, with exit 1, and writes nothing, also with --json`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const [space, factory] = ask(t, checkout);
    const before = spaces();
    const ownBroken = path.join(SPACES, "acme/factories/broken/factory.yaml");
    const brokenBefore = existsSync(ownBroken) ? readFileSync(ownBroken, "utf8") : null;
    const plain = hive(checkout, "space", "factory", space, factory);
    assert.equal(plain.status, 1, plain.stderr);
    assert.equal(plain.stdout, "");
    for (const said of says) assert.ok(plain.stderr.includes(said), `${said} is in ${plain.stderr}`);
    const json = hive(checkout, "space", "factory", space, factory, "--json");
    assert.equal(json.status, 1, json.stderr);
    assert.equal(json.stderr, "");
    const { refused } = JSON.parse(json.stdout) as { refused: string };
    for (const said of says) assert.ok(refused.includes(said), `${said} is in ${refused}`);
    assert.deepEqual(spaces(), before);
    assert.equal(existsSync(ownBroken) ? readFileSync(ownBroken, "utf8") : null, brokenBefore);
  });
}

const SYSTEM = "https://claude.ai/design/p/abc/artifact/system";
const PROTOTYPES = "https://claude.ai/public/artifacts/prototypes";

/** What hive space design says it leaves as it is, once it has set or taken out the design of `kind`. */
const designLeft = (kind: string, set: boolean) => [
  `Cards under way keep the copy of the ${kind} design that they have.`,
  ...(set ? [`New worktrees get no copy of it until a chat saves the design and runs hive design saved ${kind}.`] : []),
];

test("hive space design sets the link in hive.yaml, keeps its comments and other keys, and hive design then lists it", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: "# our space\nfactory: default\nissues: LAB # the team\n" });
  const { status, stdout, stderr } = hive(checkout, "space", "design", "acme", "system", SYSTEM);
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.equal(stdout, `Set the system design of the space acme in ${space}:\n  hive.yaml:\n    + design:\n    +   system: ${SYSTEM}\nLeft as it is:\n${designLeft("system", true).map((line) => `  ${line}\n`).join("")}`);
  assert.equal(readFileSync(path.join(space, "hive.yaml"), "utf8"), `# our space\nfactory: default\nissues: LAB # the team\ndesign:\n  system: ${SYSTEM}\n`);
  const listed = hive(checkout, "design");
  assert.equal(listed.status, 0, listed.stderr);
  assert.ok(listed.stdout.includes(`  system: ${SYSTEM}\n    save its files in ${path.join(space, "design/system")}\n`), listed.stdout);
});

test("hive space design gives a space with no hive.yaml one, with the link", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: null });
  const { status, stdout, stderr } = hive(checkout, "space", "design", "acme", "prototypes", PROTOTYPES);
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.ok(stdout.startsWith(`Set the prototypes design of the space acme in ${space}:\n  hive.yaml:\n    + design:\n    +   prototypes: ${PROTOTYPES}\n`), stdout);
  assert.equal(readFileSync(path.join(space, "hive.yaml"), "utf8"), `design:\n  prototypes: ${PROTOTYPES}\n`);
});

test("hive space design changes a link that is there already, and prints the line that went and the one that came", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const old = "https://claude.ai/design/p/abc/artifact/old";
  const space = inSpace(t, checkout, { file: `factory: default\ndesign:\n  system: ${old} # ours\n  prototypes: ${PROTOTYPES}\n` });
  const { status, stdout, stderr } = hive(checkout, "space", "design", "acme", "system", SYSTEM);
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.ok(stdout.startsWith(`Set the system design of the space acme in ${space}:\n  hive.yaml:\n    -   system: ${old} # ours\n    +   system: ${SYSTEM} # ours\n`), stdout);
  assert.equal(readFileSync(path.join(space, "hive.yaml"), "utf8"), `factory: default\ndesign:\n  system: ${SYSTEM} # ours\n  prototypes: ${PROTOTYPES}\n`);
});

test("hive space design --remove takes the kind out, then design when it is left empty, and says so of a kind that isn't named, writing nothing", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: `# our space\nfactory: default # the factory\ndesign:\n  system: ${SYSTEM}\n  prototypes: ${PROTOTYPES}\n` });
  const file = path.join(space, "hive.yaml");
  // Each row is the kind taken out, what hive.yaml says after, and how the output starts.
  const rows: [kind: string, after: string, starts: string][] = [
    ["system", `# our space\nfactory: default # the factory\ndesign:\n  prototypes: ${PROTOTYPES}\n`, `Took the system design out of the space acme in ${space}:\n  hive.yaml:\n    -   system: ${SYSTEM}\nLeft as it is:\n  ${designLeft("system", false)[0]}\n`],
    ["prototypes", "# our space\nfactory: default # the factory\n", `Took the prototypes design out of the space acme in ${space}:\n  hive.yaml:\n    - design:\n    -   prototypes: ${PROTOTYPES}\n`],
    ["system", "# our space\nfactory: default # the factory\n", `Nothing to take out of the space acme in ${space}:\nLeft as it is:\n  The space acme names no system design, so nothing was written.\n`],
  ];
  for (const [kind, after, starts] of rows) {
    const { status, stdout, stderr } = hive(checkout, "space", "design", "acme", kind, "--remove");
    assert.equal(stderr, "");
    assert.equal(status, 0);
    assert.ok(stdout.startsWith(starts), stdout);
    assert.equal(readFileSync(file, "utf8"), after);
  }
});

test("hive space design --dry-run says what it would write, and writes nothing, and --json gives it for a program, also with --remove", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout);
  const before = spaces();
  const dry = hive(checkout, "space", "design", "acme", "system", SYSTEM, "--dry-run");
  assert.equal(dry.stderr, "");
  assert.equal(dry.status, 0);
  assert.ok(dry.stdout.startsWith(`The system design of the space acme would be set in ${space}, but --dry-run writes nothing:\n  hive.yaml:\n    + design:\n    +   system: ${SYSTEM}\n`), dry.stdout);
  assert.deepEqual(spaces(), before);
  const expected = (written: boolean, set: boolean) => ({
    space: "acme",
    folder: space,
    written,
    hiveYaml: set ? { removed: [], added: ["design:", `  system: ${SYSTEM}`] } : { removed: ["design:", `  system: ${SYSTEM}`], added: [] },
    links: { made: [], removed: [] },
    untouched: designLeft("system", set),
  });
  const file = path.join(space, "hive.yaml");
  for (const dryRun of [true, false]) {
    const { status, stdout, stderr } = hive(checkout, "space", "design", "acme", "system", SYSTEM, "--json", ...(dryRun ? ["--dry-run"] : []));
    assert.equal(stderr, "");
    assert.equal(status, 0);
    assert.deepEqual(JSON.parse(stdout), expected(!dryRun, true));
    assert.equal(readFileSync(file, "utf8"), dryRun ? "factory: default\n" : `factory: default\ndesign:\n  system: ${SYSTEM}\n`);
  }
  const dryRemove = hive(checkout, "space", "design", "acme", "system", "--remove", "--dry-run");
  assert.equal(dryRemove.status, 0, dryRemove.stderr);
  assert.ok(dryRemove.stdout.startsWith(`The system design of the space acme would be taken out in ${space}, but --dry-run writes nothing:\n  hive.yaml:\n    - design:\n`), dryRemove.stdout);
  for (const dryRun of [true, false]) {
    const { status, stdout, stderr } = hive(checkout, "space", "design", "acme", "system", "--remove", "--json", ...(dryRun ? ["--dry-run"] : []));
    assert.equal(stderr, "");
    assert.equal(status, 0);
    assert.deepEqual(JSON.parse(stdout), expected(!dryRun, false));
    assert.equal(readFileSync(file, "utf8"), dryRun ? `factory: default\ndesign:\n  system: ${SYSTEM}\n` : "factory: default\n");
  }
});

/** Each row is what is wrong, how it comes about for the space acme of the repo in `checkout`, as the arguments that hive space design is given after design, and what hive says of it. */
const REFUSED_DESIGN: [what: string, ask: (t: TestContext, checkout: string) => string[], says: string[]][] = [
  ["the kind is one that hive doesn't know", (t, checkout) => (inSpace(t, checkout), ["acme", "colours", SYSTEM]), ["hive doesn't know the design colours, only system and prototypes"]],
  ["the kind to take out is one that hive doesn't know", (t, checkout) => (inSpace(t, checkout), ["acme", "colours", "--remove"]), ["hive doesn't know the design colours, only system and prototypes"]],
  ["the link is on another host", (t, checkout) => (inSpace(t, checkout), ["acme", "system", "https://example.com/artifact/x"]), ["design system has to be one https://claude.ai/ link with artifact in its path"]],
  ["the link has no artifact in its path", (t, checkout) => (inSpace(t, checkout), ["acme", "system", "https://claude.ai/chat/x"]), ["design system has to be one https://claude.ai/ link with artifact in its path"]],
  ["the link has more than the link", (t, checkout) => (inSpace(t, checkout), ["acme", "prototypes", `see ${PROTOTYPES}`]),["design prototypes has to be one https://claude.ai/ link with artifact in its path"]],
  ["the space isn't there", (t, checkout) => (inSpace(t, checkout), ["nosuch", "system", SYSTEM]), ["The space nosuch isn't there", "The spaces there are: acme"]],
  ["the space's name has a /", (t, checkout) => (inSpace(t, checkout), ["acme/repos", "system", SYSTEM]), ["the name of one folder"]],
  ["the space's name starts with a dot", (t, checkout) => (inSpace(t, checkout), [".acme", "system", SYSTEM]), ["whose names start with a dot"]],
  ["hive.yaml isn't YAML", (t, checkout) => (inSpace(t, checkout, { file: "factory: [default\n" }), ["acme", "system", SYSTEM]), ["hive.yaml isn't YAML", "Put it right by hand"]],
  ["hive.yaml is a list", (t, checkout) => (inSpace(t, checkout, { file: "- a list\n" }), ["acme", "system", "--remove"]), ["hive.yaml isn't a mapping of keys to values", "Put it right by hand"]],
  ["design in hive.yaml isn't a mapping", (t, checkout) => (inSpace(t, checkout, { file: "factory: default\ndesign: x\n" }), ["acme", "system", SYSTEM]), ["design in ", "isn't a mapping of system and prototypes", "Put it right by hand"]],
];

for (const [what, ask, says] of REFUSED_DESIGN) {
  test(`when ${what}, hive space design says why, with exit 1, and writes nothing, also with --json`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const asked = ask(t, checkout);
    const before = spaces();
    const plain = hive(checkout, "space", "design", ...asked);
    assert.equal(plain.status, 1, plain.stderr);
    assert.equal(plain.stdout, "");
    for (const said of says) assert.ok(plain.stderr.includes(said), `${said} is in ${plain.stderr}`);
    const json = hive(checkout, "space", "design", ...asked, "--json");
    assert.equal(json.status, 1, json.stderr);
    assert.equal(json.stderr, "");
    const { refused } = JSON.parse(json.stdout) as { refused: string };
    for (const said of says) assert.ok(refused.includes(said), `${said} is in ${refused}`);
    assert.deepEqual(spaces(), before);
  });
}

test("hive space with arguments that it can't take gives the usage, with exit 2", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const before = spaces();
  for (const args of [
    ["space"],
    ["space", "nope"],
    ["space", "new"],
    ["space", "new", "acme"],
    ["space", "new", "acme", "--repo", checkout, "--bogus"],
    ["space", "new", "acme", "more", "--repo", checkout],
    ["space", "new", "acme", "--repo"],
    ["space", "rename"],
    ["space", "rename", "acme"],
    ["space", "rename", "acme", "shop", "more"],
    ["space", "rename", "acme", "shop", "--bogus"],
    ["space", "factory"],
    ["space", "factory", "acme"],
    ["space", "factory", "acme", "default", "more"],
    ["space", "factory", "acme", "default", "--bogus"],
    ["space", "design"],
    ["space", "design", "acme"],
    ["space", "design", "acme", "system"],
    ["space", "design", "acme", "system", SYSTEM, "more"],
    ["space", "design", "acme", "system", SYSTEM, "--remove"],
    ["space", "design", "acme", "system", "--bogus"],
    ["space", "repo"],
    ["space", "repo", "acme"],
    ["space", "repo", "acme", "web", "more", "--remove"],
    ["space", "repo", "acme", checkout, "more"],
    ["space", "repo", "acme", checkout, "--bogus"],
    ["space", "repo", "--remove"],
    ["space", "repo", "acme", "--add"],
    ["space", "repo", "acme", "--add", "--remove"],
    ["space", "repo", "acme", checkout, "--add", "--remove"],
    ["space", "remove"],
    ["space", "remove", "a", "b"],
    ["space", "remove", "acme", "--bogus"],
  ]) {
    const { status, stderr } = hive(checkout, ...args);
    assert.equal(status, 2, args.join(" "));
    assert.match(stderr, /^Usage:\n/);
    for (const form of [/\n  hive space design <space> <system\|prototypes> <link> \[--dry-run\] \[--json\]\n/, /\n  hive space design <space> <system\|prototypes> --remove \[--dry-run\] \[--json\]\n/]) assert.match(stderr, form);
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
  assert.equal(factoryOf(b), DEFAULT);
});

test("hive space repo makes the space's repos when it has none", (t) => {
  const { b, space, name } = twoRepos(t);
  rmSync(path.join(space, "repos"), { recursive: true });
  const { status, stdout, stderr } = hive(b, "space", "repo", name, b);
  assert.equal(status, 0, stderr);
  assert.equal(stdout, `Changed the repo of the space ${name} in ${space}:\n  repos/repo → ${b}\n`);
  assert.equal(readlinkSync(path.join(space, "repos/repo")), b);
});

/** What hive space repo --add says of the labels, for a space that then has `repos`, each by its name and main folder. */
function labelsNote(space: string, repos: [name: string, main: string][]): string {
  return `The space ${space} now has several repos, so each of its issues needs the label of its repo to start: ${repos.map(([name, main]) => `Repo/${name} for ${main}`).join(", ")}`;
}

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

/** A folder in no checkout with the folder inside in it, which the space's repos has a link to as `web`, beside A. */
function linkedOutside(t: TestContext, space: string): { folder: string; inside: string } {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-plain-")));
  t.after(() => rmSync(folder, { recursive: true }));
  const inside = path.join(folder, "inside");
  mkdirSync(inside);
  symlinkSync(inside, path.join(space, "repos/web"));
  return { folder, inside };
}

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

for (const [what, make] of LEADS_UNREAD) {
  for (const [form, argsOf, left, stays, noRepo] of GOES_ON) {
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
