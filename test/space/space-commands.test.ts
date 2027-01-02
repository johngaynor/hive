// Starts hive: space, factories, design
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { factoryOf } from "../../src/space/space.ts";
import { git } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { FACTORY, clonedRepo, inSpace, linkLost, linkSecondRepo, ownDefault, setEnv, swap, whyRefused } from "../fake-claude.ts";
import { hive } from "../fake-cli.ts";
import { sharedRepo, strict, tempFolder, withImports, withManifest } from "../factory/imports-shared.ts";
import { heldFolder, holdFactory } from "../held-factory.ts";
import "../leftovers.ts";
import { SPACES, labelsNote, newRepo, spaces, spacesAndRepos } from "./space-shared.ts";

/** The hive.yaml of a space that names a factory default which it doesn't have yet, as inSpace gives it one unless it is given a file. */
const LACKS = "factory: default\n";

/** What a shared factory has beside its steps and workers: the folder of each of its automations, and the name of each scorer by its folder. */
interface Parts {
  automations?: string[];
  scorers?: Record<string, string>;
}

/** Makes the test factory in factories/<name> of a shared repo, in place of what is there, with `parts` and a bundle of its name. */
const sharing = (parts: Parts = {}, name = "default") => (work: string): void => {
  const factory = path.join(work, "factories", name);
  rmSync(factory, { recursive: true, force: true });
  cpSync(FACTORY, factory, { recursive: true });
  withManifest(factory, `{ ${name}: { blueprints: [${name}], workers: [foreman, reviewer] } }`);
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(factory, file)), { recursive: true });
    writeFileSync(path.join(factory, file), text);
  };
  for (const automation of parts.automations ?? []) write(`automations/${automation}/automation.md`, `---\ndisplayName: Tidy\nstage: plan\ntriggers:\n  - provider: hive\n    event: do\n---\nTidy it.\n`);
  for (const [folder, scorer] of Object.entries(parts.scorers ?? {})) write(`scorers/${folder}/scorer.md`, `---\nname: ${scorer}\nscopeMode: task\nlabels: [{ value: good, score: 1 }, { value: bad, score: 0 }]\npassingScore: 0.5\n---\nGrade it.\n`);
};

/** The repo that hive space new, and hive space factory --extend, take a factory from when no --source is given. */
const USUAL_SOURCE = "johngaynor/hive-factories";

/** The factory.yaml that hive writes for a space's own factory that extends the factory `name` that sharing makes. */
const extendingYaml = (name = "default") =>
  `schemaVersion: "0.2.0"\nname: Default\nrepositories: []\nworkerDefaults:\n  harness: { type: claude-code, model: "" }\nblueprint:\n  extends: base/${name}\n`;

/** The import file that it writes, with `more` after the lines that each has. */
const baseYaml = (source: string, more = "", name = "default") => `source: ${source}\npath: factories/${name}\nbundles: [${name}]\n${more}`;

/** What it prints of the two files, for the factory `name`. */
const filesText = (files: { file: string; text: string }[]) => files.map(({ file, text }) => `  ${file}:\n${text.trimEnd().split("\n").map((line) => `    + ${line}\n`).join("")}`).join("");

/** Has the repo that hive goes by with no --source have the factory default that sharing makes, and gives the files of a space's own factory that extends it. */
function sharedFiles(t: TestContext): { file: string; text: string }[] {
  const sha = sharedRepo(t, { ownHome: false, named: USUAL_SOURCE }).commit(sharing());
  return [{ file: "factories/default/factory.yaml", text: extendingYaml() }, { file: "factories/default/imports/base.yaml", text: baseYaml(`${USUAL_SOURCE}@${sha}`) }];
}

/** Each row is what hive space new is given beside the repo, where `older` is the older of the two commits of the shared repo `named`, the one factory there, and whether the space's goes by that older commit. */
const MAKES: [what: string, given: (older: string) => string[], named: string, factory: string, isOlder: boolean][] = [
  ["no factory", () => [], USUAL_SOURCE, "default", false],
  ["--factory", () => ["--factory", "docs"], USUAL_SOURCE, "docs", false],
  ["a repo as --source and no factory", () => ["--source", "acme/parts"], "acme/parts", "default", false],
  ["--factory, and a repo and a commit as --source", (older) => ["--factory", "docs", "--source", `acme/parts@${older}`], "acme/parts", "docs", true],
];

for (const [what, given, named, factory, isOlder] of MAKES) {
  test(`hive space new with ${what} makes the space, with a factory of its own that extends the shared one and a link to the repo, and cards of the repo go through it`, (t) => {
    const { commit } = sharedRepo(t, { ownHome: false, named });
    const older = commit(sharing({}, factory));
    const newer = commit(sharing({ automations: ["tidy"] }, factory));
    const { checkout, name } = newRepo(t);
    const { status, stdout, stderr } = hive(checkout, "space", "new", name, "--repo", checkout, ...given(older));
    assert.equal(stderr, "");
    assert.equal(status, 0);
    const folder = path.join(SPACES, name);
    const line = `factory: space:${factory}`;
    const base = isOlder ? baseYaml(`${named}@${older}`, "", factory) : baseYaml(`${named}@${newer}`, "automations: { include: [tidy] }\n", factory);
    const files = [{ file: `factories/${factory}/factory.yaml`, text: extendingYaml(factory) }, { file: `factories/${factory}/imports/base.yaml`, text: base }];
    assert.ok(stdout.startsWith(`Made the space ${name} in ${folder}:\n${filesText(files)}  hive.yaml:\n    + ${line}\n  repos/repo → ${checkout}\nLeft as it is:\n`), stdout);
    assert.deepEqual(allIn(path.join(folder, "factories")), { [factory]: "(folder)", [`${factory}/factory.yaml`]: files[0]!.text, [`${factory}/imports`]: "(folder)", [`${factory}/imports/base.yaml`]: files[1]!.text });
    assert.equal(readFileSync(path.join(folder, "hive.yaml"), "utf8"), `${line}\n`);
    assert.equal(readlinkSync(path.join(folder, "repos/repo")), checkout);
    assert.deepEqual(readdirSync(SPACES).filter((one) => one.startsWith(".")), [], "no half-made space is left");
    assert.ok(hive(checkout, "factories").stdout.includes(`${name}, in ${folder}\n  Uses the space ${name}'s factory ${factory}\n`));
    const listed = JSON.parse(hive(checkout, "factories", "--json").stdout) as { spaces: { factories: { graph?: { steps: object[] } }[] }[] };
    const steps = listed.spaces.flatMap((space) => space.factories.flatMap((factory) => factory.graph?.steps ?? []));
    assert.ok(steps.length > 0 && steps.every((step) => "may" in step && !("push" in step)), "each step of a graph says what its agent may do, and none whether it may push");
    assert.equal(factoryOf(checkout), path.join(folder, "factories", factory));
  });
}

test("hive space new makes the space when a killed hive left a half-made and a half-removed one with a link to the repo", (t) => {
  sharedFiles(t);
  const { checkout, name } = newRepo(t);
  for (const left of [`.${name}.new-123`, `.${name}.removing-123`]) inSpace(t, checkout, { name: left });
  const before = spacesAndRepos();
  const { status, stderr } = hive(checkout, "space", "new", name, "--repo", checkout);
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.equal(factoryOf(checkout), path.join(SPACES, name, "factories/default"));
  assert.deepEqual(spacesAndRepos(), { ...before, [name]: { yaml: "factory: space:default\n", repos: { repo: checkout } } }); // The leftovers stay as they were.
});

test("hive space new --dry-run says what it would write, and writes nothing", (t) => {
  const files = sharedFiles(t);
  const { checkout, name } = newRepo(t);
  const before = spaces();
  const { status, stdout, stderr } = hive(checkout, "space", "new", name, "--repo", checkout, "--dry-run");
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.ok(stdout.startsWith(`The space ${name} would be made in ${path.join(SPACES, name)}, but --dry-run writes nothing:\n${filesText(files)}  hive.yaml:\n    + factory: space:default\n  repos/repo → ${checkout}\n`), stdout);
  assert.deepEqual(spaces(), before);
});

test("hive space new --json gives what it wrote, or with --dry-run what it would write, for a program", (t) => {
  const files = sharedFiles(t);
  const { checkout, name } = newRepo(t);
  const expected = (written: boolean) => ({
    space: name,
    folder: path.join(SPACES, name),
    written,
    files,
    hiveYaml: { removed: [], added: ["factory: space:default"] },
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
  const files = sharedFiles(t);
  const { checkout, name } = newRepo(t);
  const web = repoCalled(t, "web");
  const { status, stdout, stderr } = hive(checkout, "space", "new", name, "--repo", web, "--repo", checkout);
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.equal(
    stdout,
    `Made the space ${name} in ${path.join(SPACES, name)}:\n${filesText(files)}  hive.yaml:\n    + factory: space:default\n  repos/web → ${web}\n  repos/repo → ${checkout}\nLeft as it is:\n  ${spaceLabelNote(name)}\n  ${labelsNote(name, [["repo", checkout], ["web", web]])}\n`,
  );
  assert.deepEqual(spacesAndRepos()[name], { yaml: "factory: space:default\n", repos: { repo: checkout, web } });
  assert.deepEqual(readdirSync(SPACES).filter((one) => one.startsWith(".")), [], "no half-made space is left");
});

test("hive space new with --repo twice and --dry-run says what it would write, and writes nothing, and --json gives both links for a program", (t) => {
  const files = sharedFiles(t);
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
  assert.equal(run("--dry-run"), `The space ${name} would be made in ${folder}, but --dry-run writes nothing:\n${filesText(files)}  hive.yaml:\n    + factory: space:default\n  repos/web → ${web}\n  repos/repo → ${checkout}\nLeft as it is:\n${untouched.map((note) => `  ${note}\n`).join("")}`);
  assert.deepEqual(spaces(), before);
  const expected = (written: boolean) => ({
    space: name,
    folder,
    written,
    files,
    hiveYaml: { removed: [], added: ["factory: space:default"] },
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

/** How a refusal is set up: the name and the --repo and other arguments that hive space new is given. */
type Asked = { name: string; args: string[] };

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
    ? ([["the second repo's folder has the first one's name in capitals, on a disk that takes them for one", (t, checkout) => (sharedFiles(t), { name: "acme", args: ["--repo", checkout, "--repo", repoCalled(t, "REPO")] }), (checkout) => nameTaken("REPO", checkout)]] satisfies typeof REFUSED)
    : []),
  ...([["hive:default", "default"], ["space:docs", "docs"]] as const).map(([given, name]): (typeof REFUSED)[number] => [
    `--factory is "${given}", with a prefix`,
    (_, checkout) => ({ name: "acme", args: ["--repo", checkout, "--factory", given] }),
    `The space acme can't be made, since --factory names a folder in the shared repo's factories/, with no prefix, and not "${given}". Write --factory ${name}.`,
  ]),
  ...["hive:a/b", "hive:", "a/b", ""].map((given): (typeof REFUSED)[number] => [
    `--factory is "${given}"`,
    (_, checkout) => ({ name: "acme", args: ["--repo", checkout, "--factory", given] }),
    `The space acme can't be made, since --factory has to give the name of one folder in the shared repo's factories/, such as default, and not "${given}".`,
  ]),
  ["--source names no repo", (_, checkout) => ({ name: "acme", args: ["--repo", checkout, "--source", "parts"] }), `The space acme can't be made, since --source has to be <owner>/<repo> on github.com, or <owner>/<repo>@<the commit's 40-character SHA>, and not "parts".`],
  ["GitHub can't be asked for the newest commit", (_, checkout) => ({ name: "acme", args: ["--repo", checkout] }), `The space acme can't be made, since GitHub couldn't be asked for the newest commit of ${USUAL_SOURCE}: `], // The tests have git reach no other computer.
  ["the shared repo has no such factory", (t, checkout) => (sharedFiles(t), { name: "acme", args: ["--repo", checkout, "--factory", "small"] }), " has no folder factories/small"],
  [
    "--source is given for a factory that the repo holds itself",
    (_, checkout) => (holdFactory(checkout, "small"), { name: "acme", args: ["--repo", checkout, "--factory", "repo:small", "--source", "acme/parts"] }),
    "The space acme can't be made, since --source names the repo of a shared factory to extend, and --factory repo:small names one that the repo holds itself, which extends nothing from there. Leave out --source.",
  ],
  ...([
    ["the origin of a repo that is to hold the factory is gone", (checkout) => git(checkout, "remote", "set-url", "origin", `${checkout}-gone`)],
    ["git can't list the remotes of a repo that is to hold the factory", (checkout) => breakRemotes(checkout)],
  ] satisfies [string, (checkout: string) => unknown][]).map(([what, breaks]): (typeof REFUSED)[number] => [
    what,
    (_, checkout) => (holdFactory(checkout, "small"), breaks(checkout), { name: "acme", args: ["--repo", checkout, "--factory", "repo:small"] }),
    "The space acme can't be made, since hive can't read the factories of the repo repo: ",
  ]),
  ["the repo doesn't hold the factory",(_, checkout) => ({ name: "acme", args: ["--repo", checkout, "--factory", "repo:small"] }), "--factory repo:small is no factory that it can name: a hive.yaml that says factory: repo:small names the factory repo:small, but the repo repo has no folder factories/small on origin's default branch.\nThe repo repo's own factories, in factories/ on origin's default branch: none"],
  [
    "only the first of the repos holds the factory",
    (t, checkout) => {
      holdFactory(checkout, "small");
      return { name: "acme", args: ["--repo", checkout, "--repo", repoCalled(t, "web"), "--factory", "repo:small"] };
    },
    "the repo web has no folder factories/small on origin's default branch",
  ],
  [
    "the shared factory can't be used",
    (t, checkout) => {
      sharedRepo(t, { ownHome: false }).commit((work) => (sharing()(work), rmSync(path.join(work, "factories/default/factory.yaml"))));
      return { name: "acme", args: ["--repo", checkout, "--source", "acme/parts"] };
    },
    "The space acme can't be made, since the space acme's factory default, which it names, can't be used:\n- imports/base.yaml: ",
  ],
];

for (const [what, ask, given] of REFUSED) {
  test(`when ${what}, hive space new says why, with exit 1, and writes nothing, also with --json`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const { name, args } = ask(t, checkout);
    const says = typeof given === "string" ? given : given(checkout);
    t.after(() => rmSync(path.join(SPACES, "acme"), { recursive: true, force: true }));
    const before = spaces();
    const run = (...more: string[]) => hive(checkout, "space", "new", name, ...args, ...more);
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

/** Each row is what someone else does while hive space new fetches, as a line of shell in ~/.hive/spaces for the repo in `checkout`, what hive then says, and the space that is there after, if they made one. */
const MEANWHILE_NEW: [what: string, does: (checkout: string) => string, says: (checkout: string) => string, after: "acme" | "other" | null][] = [
  ["the repo's folder is moved away", (checkout) => `mv "${checkout}" "${checkout}-moved"`, (checkout) => `${checkout}, which --repo names, isn't there.`, null],
  ["a plain folder takes the place of the repo's", (checkout) => `mv "${checkout}" "${checkout}-moved" && mkdir "${checkout}"`, (checkout) => `${checkout} is in no git checkout, and --repo has to name the main folder of a git checkout.`, null],
  ["another space gets the repo", (checkout) => `mkdir -p other/repos && ln -s "${checkout}" other/repos/repo`, (checkout) => `the repo ${checkout} is in the space other already, and no card starts in a repo that is in more than one:\n  ${SPACES}/other`, "other"],
  ["a space of that name is made", () => "mkdir acme", () => `${SPACES}/acme is there already. Give it another name.`, "acme"],
];

for (const [what, does, says, after] of MEANWHILE_NEW) {
  test(`when ${what} while hive space new fetches, it says so and makes no space`, (t) => {
    sharedFiles(t);
    const { checkout } = clonedRepo(t, { space: false });
    for (const name of ["acme", "other"]) t.after(() => rmSync(path.join(SPACES, name), { recursive: true, force: true }));
    mkdirSync(SPACES, { recursive: true });
    const before = spacesAndRepos();
    const bin = tempFolder(t);
    writeFileSync(path.join(bin, "git"), `#!/bin/sh\nfor one in "$@"; do\n  if [ "$one" = fetch ]; then (cd "${SPACES}" && ${does(checkout)}); break; fi\ndone\nPATH="${process.env.PATH}" exec git "$@"\n`, { mode: 0o755 });
    setEnv(t, "PATH", `${bin}:${process.env.PATH}`);
    const { status, stdout, stderr } = hive(path.dirname(checkout), "space", "new", "acme", "--repo", checkout);
    assert.equal(stderr, `The space acme can't be made, since ${says(checkout)}\n`);
    assert.equal(status, 1);
    assert.equal(stdout, "");
    assert.deepEqual(spacesAndRepos(), after === null ? before : { ...before, [after]: { yaml: null, repos: after === "other" ? { repo: checkout } : null } });
  });
}

/** Has the factory in `folder`, which is for any repo, be only for `repo` of the owner acme. */
const isFor = (folder: string, repo: string) => swap(folder, "factory.yaml", "repositories: []", `repositories: [{ owner: acme, name: ${repo} }]`);

/** Has the repo in `checkout` be acme/<name> on GitHub. */
const onGitHub = (checkout: string, name: string) => git(checkout, "remote", "add", "upstream", `https://github.com/acme/${name}.git`);

/** What a hive space command prints of the repos of acme named in `not`, which the factory in `folder` isn't for, since it is for `repo` of acme. */
const notForText = (folder: string, repo: string, not: string[]) =>
  not.length === 0 ? "" : `No card starts through the factory in a repo that it isn't for:\n${not.map((one) => `  ${folder} is for acme/${repo}, not for acme/${one}\n`).join("")}`;

/** Has git fail to list the remotes of the repo in `checkout`, which it still opens: the address of one has no value. */
const breakRemotes = (checkout: string) => appendFileSync(path.join(checkout, ".git/config"), '[remote "broken"]\n\turl\n');

/** How hive says that it can't tell whether the factory is for the repo in `main`, before git's own words. */
const cantTell = (main: string) => `hive can't tell whether the factory is for the repo in ${main}: `;

/** What hive space factory says of the cards that are under way, once it has set `factory`. */
const underWay = (factory: string) => `Cards under way keep the factory that they started with. Only the cards that start from now on go through ${factory}.`;

test("hive space factory sets the factory in hive.yaml, and keeps its comments and other keys as they were", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: "# our space\nfactory: default\nissues: LAB # the team\n", factories: ["small"] });
  const { status, stdout, stderr } = hive(checkout, "space", "factory", "acme", "space:small");
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.equal(stdout, `Set the factory of the space acme in ${space}:\n  hive.yaml:\n    - factory: default\n    + factory: space:small\nLeft as it is:\n  ${underWay("space:small")}\n`);
  assert.equal(readFileSync(path.join(space, "hive.yaml"), "utf8"), "# our space\nfactory: space:small\nissues: LAB # the team\n");
  assert.equal(factoryOf(checkout), path.join(space, "factories/small"));
});

test("hive space factory gives a space with no hive.yaml one, with the factory", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: null, factories: ["default"] });
  const { status, stdout, stderr } = hive(checkout, "space", "factory", "acme", "default");
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.ok(stdout.startsWith(`Set the factory of the space acme in ${space}:\n  hive.yaml:\n    + factory: default\n`), stdout);
  assert.equal(readFileSync(path.join(space, "hive.yaml"), "utf8"), "factory: default\n");
  assert.equal(factoryOf(checkout), ownDefault(space));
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

/** Makes the space acme, whose hive.yaml says `file`, or isn't there when that is null, with a factory of its own by each name in `factories` and two repos: `own`, and `api`, which is linked as api, as zz and as 123. */
function apiInSpace(t: TestContext, file: string | null, factories = ["small"]) {
  const { checkout: own } = clonedRepo(t, { space: false });
  const space = inSpace(t, own, { file, factories });
  const api = linkSecondRepo(t, space, own)[0]!;
  for (const link of ["zz", "123"]) symlinkSync(api, path.join(space, "repos", link));
  return { space, own, api, file: path.join(space, "hive.yaml") };
}

/** What hive space factory --repo api says of the cards of api, once it has set `factory`, or with null taken its factory out. */
const apiUnderWay = (factory: string | null) =>
  `Cards under way keep the factory that they started with. ${factory === null ? "The cards of the repo api that start from now on go through the space's factory again." : `Only the cards of the repo api that start from now on go through ${factory}.`}`;

/** Each row is what repo-factories has before hive space factory sets the factory of api, the space's hive.yaml then, or null when it isn't there, and after, and the lines that it prints as gone and come. */
const SETS_FOR_API: [what: string, before: string | null, after: string, lines: string[]][] = [
  ["isn't there, and neither is hive.yaml", null, "repo-factories:\n  api: space:small\n", ["+ repo-factories:", "+   api: space:small"]],
  [
    "isn't there",
    "# our space\nfactory: default # for all\nissues: LAB\n",
    "# our space\nfactory: default # for all\nissues: LAB\nrepo-factories:\n  api: space:small\n",
    ["+ repo-factories:", "+   api: space:small"],
  ],
  ["has no value", "factory: default\nrepo-factories: # by repo\nissues: LAB\n", "factory: default\nrepo-factories:\n  # by repo\n  api: space:small\nissues: LAB\n", ["- repo-factories: # by repo", "+ repo-factories:", "+   # by repo", "+   api: space:small"]],
  ["is an empty mapping", "factory: default\nrepo-factories: {}\n", "factory: default\nrepo-factories:\n  api: space:small\n", ["- repo-factories: {}", "+ repo-factories:", "+   api: space:small"]],
  ["names another repo", "factory: default\nrepo-factories:\n  # not ours\n  shop: docs\n", "factory: default\nrepo-factories:\n  # not ours\n  shop: docs\n  api: space:small\n", ["+   api: space:small"]],
  ["names the repo", "factory: default\nrepo-factories:\n  api: docs # for now\n", "factory: default\nrepo-factories:\n  api: space:small # for now\n", ["-   api: docs # for now", "+   api: space:small # for now"]],
  ["names the repo by another of its links", "factory: default\nrepo-factories:\n  zz: docs\n", "factory: default\nrepo-factories:\n  zz: space:small\n", ["-   zz: docs", "+   zz: space:small"]],
  ["names the repo by two of its links, the first by name a number", "factory: default\nrepo-factories:\n  zz: default\n  123: docs\n", "factory: default\nrepo-factories:\n  zz: default\n  123: space:small\n", ["-   123: docs", "+   123: space:small"]],
];

for (const [what, before, after, lines] of SETS_FOR_API) {
  test(`hive space factory --repo sets the factory of only that repo, when repo-factories ${what}`, (t) => {
    const { space, own, api, file } = apiInSpace(t, before, ["default", "small"]);
    const { status, stdout, stderr } = hive(own, "space", "factory", "acme", "space:small", "--repo", "api");
    assert.equal(stderr, "");
    assert.equal(status, 0);
    assert.equal(stdout, `Set the factory of the repo api of the space acme in ${space}:\n  hive.yaml:\n${lines.map((line) => `    ${line}\n`).join("")}Left as it is:\n  ${apiUnderWay("space:small")}\n`);
    assert.equal(readFileSync(file, "utf8"), after);
    assert.equal(factoryOf(api), path.join(space, "factories/small"));
    if (before === null) assert.throws(() => factoryOf(own), /names no factory/);
    else assert.equal(factoryOf(own), ownDefault(space));
  });
}

test("hive space factory --repo --remove takes the repo out by all of its links, then repo-factories when it is left empty, and says so of a repo that isn't named, writing nothing", (t) => {
  const { space, own, api, file } = apiInSpace(t, "# our space\nfactory: default # for all\nrepo-factories:\n  shop: docs\n  api: space:small\n  zz: docs\n", ["default", "small"]);
  const took = `Took the factory of the repo api of the space acme out in ${space}:\n  hive.yaml:\n`;
  const left = `Left as it is:\n  ${apiUnderWay(null)}\n`;
  const none = `Nothing to take out of the space acme in ${space}:\nLeft as it is:\n  The space acme names no factory for the repo api, so nothing was written.\n`;
  const bare = "# our space\nfactory: default # for all\n";
  const shop = `${bare}repo-factories:\n  shop: docs\n`;
  // Each row is what hive.yaml says before, or null for what the row above left, what it says after, and the output.
  const rows: [before: string | null, after: string, says: string][] = [
    [null, shop, `${took}    -   api: space:small\n    -   zz: docs\n${left}`],
    [null, shop, none],
    [`${bare}repo-factories:\n  api: space:small\n`, bare, `${took}    - repo-factories:\n    -   api: space:small\n${left}`],
    [null, bare, none],
    [`${bare}repo-factories:\n`, `${bare}repo-factories:\n`, none],
  ];
  for (const [before, after, says] of rows) {
    if (before !== null) writeFileSync(file, before);
    const { status, stdout, stderr } = hive(own, "space", "factory", "acme", "--repo", "api", "--remove");
    assert.equal(stderr, "");
    assert.equal(status, 0);
    assert.equal(stdout, says);
    assert.equal(readFileSync(file, "utf8"), after);
    assert.equal(factoryOf(api), ownDefault(space));
  }
});

test("hive space factory --repo --remove in a space with no hive.yaml says that it names no factory for the repo, and makes none", (t) => {
  const { space, own, file } = apiInSpace(t, null);
  const { status, stdout, stderr } = hive(own, "space", "factory", "acme", "--repo", "api", "--remove");
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.equal(stdout, `Nothing to take out of the space acme in ${space}:\nLeft as it is:\n  The space acme names no factory for the repo api, so nothing was written.\n`);
  assert.ok(!existsSync(file));
});

/** Each row is why no card of api can go through the space's factory once api's own is taken out, the lines of hive.yaml before repo-factories, what it says after, and part of what hive then says. The space's own factory small can't be used. */
const LEAVES_API_NONE: [what: string, factory: string, after: string, says: string][] = [
  ["is missing", "", "{}\n", `${SPACES}/acme/hive.yaml names no factory. It has to name the factory`],
  ["is one that nobody has", "factory: nosuch\n", "factory: nosuch\n", `${SPACES}/acme/hive.yaml names the factory nosuch, which the space doesn't have`],
  ["can't be used", "factory: space:small\n", "factory: space:small\n", "The factory small that the space names is the space's own, and hive uses none of another place in its stead.\n"],
];

for (const [what, factory, after, says] of LEAVES_API_NONE) {
  test(`hive space factory --repo --remove takes the repo out and says that none of its cards starts, and why, when the space's factory ${what}`, (t) => {
    const { space, own, api, file } = apiInSpace(t, `${factory}repo-factories:\n  api: docs\n`);
    writeFileSync(path.join(space, "factories/small/factory.yaml"), "name: [small");
    const { status, stdout, stderr } = hive(own, "space", "factory", "acme", "--repo", "api", "--remove");
    assert.equal(stderr, "");
    assert.equal(status, 0);
    const note = "Left as it is:\n  Cards under way keep the factory that they started with. No card of the repo api starts from now on, until the space's factory can be used:\n";
    assert.ok(stdout.includes(`${note}${says}`), stdout);
    assert.ok(!stdout.includes("again"), stdout);
    assert.equal(readFileSync(file, "utf8"), after);
    assert.throws(() => factoryOf(api), (error: Error) => error.message.includes(says));
  });
}

test("hive space factory --repo --dry-run says what it would write, and writes nothing, and --json gives it for a program, also with --remove", (t) => {
  const without = "factory: default\n";
  const named = `${without}repo-factories:\n  api: space:small\n`;
  const { space, own, file } = apiInSpace(t, without, ["default", "small"]);
  const lines = ["repo-factories:", "  api: space:small"];
  for (const set of [true, false]) {
    const [args, before, after] = set ? [["space:small", "--repo", "api"], without, named] : [["--repo", "api", "--remove"], named, without];
    const dry = hive(own, "space", "factory", "acme", ...args, "--dry-run");
    assert.equal(dry.stderr, "");
    assert.equal(dry.status, 0);
    const header = `The factory of the repo api of the space acme would be ${set ? "set" : "taken out"} in ${space}, but --dry-run writes nothing:`;
    assert.ok(dry.stdout.startsWith(`${header}\n  hive.yaml:\n${lines.map((line) => `    ${set ? "+" : "-"} ${line}\n`).join("")}`), dry.stdout);
    assert.equal(readFileSync(file, "utf8"), before);
    for (const dryRun of [true, false]) {
      const { status, stdout, stderr } = hive(own, "space", "factory", "acme", ...args, "--json", ...(dryRun ? ["--dry-run"] : []));
      assert.equal(stderr, "");
      assert.equal(status, 0);
      assert.deepEqual(JSON.parse(stdout), {
        space: "acme",
        folder: space,
        written: !dryRun,
        hiveYaml: set ? { removed: [], added: lines } : { removed: lines, added: [] },
        links: { made: [], removed: [] },
        untouched: [apiUnderWay(set ? "space:small" : null)],
      });
      assert.equal(readFileSync(file, "utf8"), dryRun ? before : after);
    }
  }
});

/** Each row is what else hive space factory acme repo:small is given, the space's hive.yaml after it, when it says factory: default before, and the lines that it prints as gone and come. */
const SETS_HELD: [more: string[], after: string, lines: string[]][] = [
  [[], "factory: repo:small\n", ["- factory: default", "+ factory: repo:small"]],
  [["--repo", "api"], "factory: default\nrepo-factories:\n  api: repo:small\n", ["+ repo-factories:", "+   api: repo:small"]],
];

for (const [more, after, lines] of SETS_HELD) {
  test(`hive space factory acme ${["repo:small", ...more].join(" ")} sets the factory that each repo holds itself, and with --dry-run only says so, beside a link that hive can't use`, (t) => {
    const { space, own, api, file } = apiInSpace(t, "factory: default\n");
    for (const checkout of more.length === 0 ? [own, api] : [api]) holdFactory(checkout, "small");
    symlinkSync("gone", path.join(space, "repos/web"));
    for (const dryRun of [true, false]) {
      const { status, stdout, stderr } = hive(own, "space", "factory", "acme", "repo:small", ...more, ...(dryRun ? ["--dry-run"] : []));
      assert.deepEqual([status, stderr], [0, ""]);
      const [head, yaml, ...rest] = stdout.split("\n");
      assert.ok(head!.endsWith(dryRun ? "--dry-run writes nothing:" : `in ${space}:`), head);
      assert.deepEqual([yaml, ...rest.slice(0, lines.length)], ["  hive.yaml:", ...lines.map((line) => `    ${line}`)]);
      const note = `  hive can't use repos/web, so it doesn't say whether that repo has the factory: It leads to ${path.join(space, "repos/gone")}, which isn't there`;
      assert.deepEqual(rest.slice(lines.length), ["Left as it is:", `  ${more.length === 0 ? underWay("repo:small") : apiUnderWay("repo:small")}`, ...(more.length === 0 ? [note] : []), ""]);
      assert.equal(readFileSync(file, "utf8"), dryRun ? "factory: default\n" : after);
    }
    assert.equal(factoryOf(api), heldFolder(api, "123", "small")); // The first of its links.
  });
}

test("hive space new --factory repo:small makes the space when each of its repos holds the factory, and --dry-run writes nothing", (t) => {
  const { checkout, name } = newRepo(t);
  const web = repoCalled(t, "web");
  holdFactory(checkout, "small");
  holdFactory(web, "small");
  for (const dryRun of [true, false]) {
    const { status, stdout, stderr } = hive(checkout, "space", "new", name, "--repo", checkout, "--repo", web, "--factory", "repo:small", ...(dryRun ? ["--dry-run"] : []));
    assert.deepEqual([status, stderr], [0, ""]);
    assert.ok(stdout.includes(":\n  hive.yaml:\n    + factory: repo:small\n  repos/repo → "), stdout);
    assert.deepEqual(spacesAndRepos()[name], dryRun ? undefined : { yaml: "factory: repo:small\n", repos: { repo: checkout, web } });
  }
  assert.equal(factoryOf(web), heldFolder(web, "web", "small"));
});

test("hive space new --factory repo:small says which of its repos the factory isn't for, and makes the space all the same", (t) => {
  const { checkout, name } = newRepo(t);
  const web = repoCalled(t, "web");
  for (const repo of [checkout, web]) holdFactory(repo, "small", (folder) => isFor(folder, "api"));
  onGitHub(checkout, "api");
  onGitHub(web, "web");
  const run = (...more: string[]) => hive(checkout, "space", "new", name, "--repo", checkout, "--repo", web, "--factory", "repo:small", ...more);
  const dry = run("--dry-run", "--json");
  assert.deepEqual([dry.status, dry.stderr], [0, ""]);
  const change = JSON.parse(dry.stdout) as { files?: object[]; notFor: string[] };
  assert.equal(change.files, undefined);
  assert.deepEqual(change.notFor, ["the repo web's factory small is for acme/api, not for acme/web"]);
  const made = run();
  assert.deepEqual([made.status, made.stderr], [0, ""]);
  assert.ok(made.stdout.includes(notForText("the repo web's factory small", "api", ["web"])), made.stdout);
  assert.deepEqual(spacesAndRepos()[name], { yaml: "factory: repo:small\n", repos: { repo: checkout, web } });
});

/** A case of a space with the repos acme/api and acme/web: the repo of acme that its own factory small is for, its hive.yaml before and after, what hive space factory acme is given, the repos that it says the factory isn't for, what it says of the cards that start from now on, what else is done to the space's repos first, and how each note on what hive can't tell starts. */
interface NotFor {
  small: string;
  before: string;
  after: string;
  args: string[];
  not: string[];
  next: string;
  first?: (t: TestContext, at: Repos) => void;
  notes?: (at: Repos) => string[];
}

/** The folder repos of the space, and the main folder of its repo web. */
interface Repos {
  repos: string;
  web: string;
}

/** How hive says that it passes over the link `name` in repos, before why. */
const cantUse = (name: string) => `hive can't use repos/${name}, so it doesn't say whether the factory is for it: `;

const setsSmall: NotFor = { small: "api", before: "factory: default\n", after: "factory: space:small\n", args: ["space:small"], not: ["web"], next: "Only the cards that start from now on go through space:small." };

const NOT_FOR: [what: string, NotFor][] = [
  ["one of the space's two", setsSmall],
  ["both of the space's two", { ...setsSmall, small: "docs", not: ["api", "web"] }],
  ["one that has a factory of its own", { ...setsSmall, before: "factory: default\nrepo-factories:\n  web: default\n", after: "factory: space:small\nrepo-factories:\n  web: default\n" }],
  ["one that is linked twice, once", { ...setsSmall, first: (_, { repos }) => symlinkSync("web", path.join(repos, "zz")) }],
  [
    "one that the space has two checkouts of, once",
    {
      ...setsSmall,
      first: (t, { repos }) => {
        const { checkout } = clonedRepo(t, { space: false });
        onGitHub(checkout, "web");
        symlinkSync(checkout, path.join(repos, "zz"));
      },
    },
  ],
  ["one beside a link that leads to itself", { ...setsSmall, first: (_, { repos }) => symlinkSync("loop", path.join(repos, "loop")), notes: () => [cantUse("loop")] }],
  ["one beside a link that leads nowhere", { ...setsSmall, first: (_, { repos }) => symlinkSync("gone", path.join(repos, "zz")), notes: ({ repos }) => [`${cantUse("zz")}It leads to ${path.join(repos, "gone")}, which isn't there`] }],
  ["one beside a link to a folder in no checkout", { ...setsSmall, first: (_, { repos, web }) => symlinkSync(path.dirname(web), path.join(repos, "zz")), notes: ({ web }) => [`${cantUse("zz")}It leads to ${path.dirname(web)}, which is no git checkout`] }],
  ["one beside a link to where hive runs no git", { ...setsSmall, first: (t, { repos }) => linkLost(t, path.join(repos, "zz")), notes: () => [cantUse("zz")] }],
  [
    "none, with a note, when repos can't be read",
    {
      ...setsSmall,
      not: [],
      first: (_, { repos }) => {
        rmSync(repos, { recursive: true });
        symlinkSync("repos", repos);
      },
      notes: ({ repos }) => [`hive can't read ${repos}, so it can't tell which of the space's repos the factory isn't for: `],
    },
  ],
  ["one beside one whose remotes git can't list", { ...setsSmall, small: "docs", not: ["api"], first: (_, { web }) => breakRemotes(web), notes: ({ web }) => [cantTell(web)] }],
  [
    "none, with a note, when git can't list the remotes of that of --repo",
    {
      ...setsSmall,
      after: "factory: default\nrepo-factories:\n  web: space:small\n",
      args: ["space:small", "--repo", "web"],
      not: [],
      next: "Only the cards of the repo web that start from now on go through space:small.",
      first: (_, { web }) => breakRemotes(web),
      notes: ({ web }) => [cantTell(web)],
    },
  ],
  [
    "none, with a note, when git can't list the remotes of that of --remove",
    {
      ...setsSmall,
      before: "factory: space:small\nrepo-factories:\n  web: default\n",
      args: ["--repo", "web", "--remove"],
      not: [],
      next: "The cards of the repo web that start from now on go by the space's factory again, if that is for the repo.",
      first: (_, { web }) => breakRemotes(web),
      notes: ({ web }) => [cantTell(web)],
    },
  ],
  ["that of --repo", { ...setsSmall, after: "factory: default\nrepo-factories:\n  web: space:small\n", args: ["space:small", "--repo", "web"], next: "Only the cards of the repo web that start from now on go through space:small." }],
  ["none, when it is for that of --repo", { ...setsSmall, after: "factory: default\nrepo-factories:\n  api: space:small\n", args: ["space:small", "--repo", "api"], not: [], next: "Only the cards of the repo api that start from now on go through space:small." }],
  [
    "that of --remove, which goes back to it",
    { ...setsSmall, before: "factory: space:small\nrepo-factories:\n  web: default\n", args: ["--repo", "web", "--remove"], next: "No card of the repo web starts from now on, since the space's factory isn't for it." },
  ],
  [
    "none, when it is for that of --remove",
    { ...setsSmall, before: "factory: space:small\nrepo-factories:\n  api: default\n", args: ["--repo", "api", "--remove"], not: [], next: "The cards of the repo api that start from now on go through the space's factory again." },
  ],
];

for (const [what, { small, before, after, args, not, next, first, notes }] of NOT_FOR) {
  test(`hive space factory, also with --dry-run and --json, makes the change and names the repos that the factory isn't for: ${what}`, (t) => {
    const { checkout: web } = clonedRepo(t, { space: false });
    const space = inSpace(t, web, { file: before, factories: ["small"] });
    const repos = path.join(space, "repos");
    renameSync(path.join(repos, path.basename(path.dirname(web))), path.join(repos, "web"));
    const api = linkSecondRepo(t, space, web)[0]!;
    onGitHub(web, "web");
    onGitHub(api, "api");
    first?.(t, { repos, web });
    const starts = [`Cards under way keep the factory that they started with. ${next}`, ...(notes?.({ repos, web }) ?? [])];
    const folder = path.join(space, "factories/small");
    isFor(folder, small);
    const file = path.join(space, "hive.yaml");
    for (const dryRun of [true, false]) {
      const run = (...more: string[]) => {
        writeFileSync(file, before);
        const { status, stdout, stderr } = hive(api, "space", "factory", "acme", ...args, ...more, ...(dryRun ? ["--dry-run"] : []));
        assert.equal(stderr, "");
        assert.equal(status, 0);
        assert.equal(readFileSync(file, "utf8"), dryRun ? before : after);
        return stdout;
      };
      const [header, ...rest] = run().split("\n");
      assert.ok(header!.endsWith(dryRun ? "--dry-run writes nothing:" : `in ${space}:`), header);
      const lines = rest.findIndex((line) => !line.startsWith("  "));
      assert.equal(rest[0], "  hive.yaml:");
      const json = JSON.parse(run("--json")) as { written: boolean; notFor?: string[]; untouched: string[] };
      assert.equal(json.written, !dryRun);
      assert.deepEqual(json.notFor, not.length === 0 ? undefined : not.map((one) => `${folder} is for acme/${small}, not for acme/${one}`));
      // A note ends in the words of git or the system, so only its start is compared.
      assert.deepEqual(json.untouched.map((note, at) => note.slice(0, starts[at]?.length)), starts);
      assert.equal(json.untouched[0], starts[0]);
      assert.equal(rest.slice(lines).join("\n"), `${notForText(folder, small, not)}Left as it is:\n${json.untouched.map((note) => `  ${note}\n`).join("")}`);
    }
  });
}

/** All that is in `folder`, at any depth and by any name, by its path there: the text of a file, where a link leads, or that it is a folder. What is behind a link isn't in the folder, such as a repo, in whose git hive fetches. It is null when the folder isn't there. */
function allIn(folder: string): Record<string, string> | null {
  if (!existsSync(folder)) return null;
  const all = readdirSync(folder, { recursive: true, withFileTypes: true }); // Which goes through links.
  const links = all.filter((entry) => entry.isSymbolicLink()).map((entry) => path.join(entry.parentPath, entry.name) + path.sep);
  const entries = all.filter((entry) => !links.some((link) => path.join(entry.parentPath, entry.name).startsWith(link))).map((entry): [string, string] => {
    const at = path.join(entry.parentPath, entry.name);
    return [path.relative(folder, at), entry.isSymbolicLink() ? `→ ${readlinkSync(at)}` : entry.isDirectory() ? "(folder)" : readFileSync(at, "utf8")];
  });
  return Object.fromEntries(entries.sort(([one], [other]) => (one < other ? -1 : 1)));
}

/** Each row is what follows --extend default, the lines of hive.yaml that come and go, hive.yaml after, and the start and end of what hive prints. */
const EXTENDS: [more: string[], lines: string[], after: string, whose: string, note: string][] = [
  [[], ["- factory: docs # for all", "+ factory: space:default # for all"], "# our space\nfactory: space:default # for all\nissues: LAB\n", "", underWay("space:default")],
  [["--repo", "api"], ["+ repo-factories:", "+   api: space:default"], "# our space\nfactory: docs # for all\nissues: LAB\nrepo-factories:\n  api: space:default\n", ", for its repo api,", apiUnderWay("space:default")],
];

for (const [more, lines, after, whose, note] of EXTENDS) {
  test(`hive space factory --extend${more.length === 0 ? "" : ` ${more.join(" ")}`} writes a factory of the space's own that extends the shared one, and sets it in hive.yaml`, (t) => {
    const { commit } = sharedRepo(t, { ownHome: false, named: USUAL_SOURCE });
    const sha = commit(sharing());
    const { space, own, api, file } = apiInSpace(t, "# our space\nfactory: docs # for all\nissues: LAB\n", ["docs", "small"]);
    const before = allIn(path.join(space, "factories"));
    const { status, stdout, stderr } = hive(own, "space", "factory", "acme", "--extend", "default", ...more);
    assert.equal(stderr, "");
    assert.equal(status, 0);
    const files = [{ file: "factories/default/factory.yaml", text: extendingYaml() }, { file: "factories/default/imports/base.yaml", text: baseYaml(`${USUAL_SOURCE}@${sha}`) }];
    assert.equal(stdout, `Gave the space acme its own factory default${whose} in ${space}:\n${filesText(files)}  hive.yaml:\n${lines.map((line) => `    ${line}\n`).join("")}Left as it is:\n  ${note}\n`);
    assert.deepEqual(allIn(path.join(space, "factories")), { ...before, default: "(folder)", "default/factory.yaml": files[0]!.text, "default/imports": "(folder)", "default/imports/base.yaml": files[1]!.text });
    assert.equal(readFileSync(file, "utf8"), after);
    const made = path.join(space, "factories/default");
    assert.equal(factoryOf(api), made);
    assert.equal(factoryOf(own) === made, more.length === 0);
  });
}

const OLDER: Parts = { automations: ["tidy"], scorers: { b: "Kind answers", a: '"8 of 10, or so"' } };
const NEWER: Parts = { automations: ["write", "audit"], scorers: { tone: "Tone" } };
const OLDER_LINES = 'automations: { include: [tidy] }\nscorers: { include: ["8 of 10, or so", Kind answers] }\n';
const NEWER_LINES = "automations: { include: [audit, write] }\nscorers: { include: [Tone] }\n";

/** Each row is what --source is given, if it is, where `older` and `newer` are the two commits of the shared repo `named`, what the factory has at each, and the import file. */
const SOURCES: [what: string, named: string, source: ((older: string) => string) | null, parts: [older: Parts, newer: Parts], file: (older: string, newer: string) => string][] = [
  ["no --source", USUAL_SOURCE, null, [OLDER, NEWER], (_, newer) => baseYaml(`${USUAL_SOURCE}@${newer}`, NEWER_LINES)],
  ["a repo as --source", "acme/parts", () => "acme/parts", [OLDER, NEWER], (_, newer) => baseYaml(`acme/parts@${newer}`, NEWER_LINES)],
  ["a repo and a commit as --source", "acme/parts", (older) => `acme/parts@${older}`, [OLDER, NEWER], (older) => baseYaml(`acme/parts@${older}`, OLDER_LINES)],
  ["a repo whose newest commit has no automation and no scorer", "acme/parts", () => "acme/parts", [OLDER, {}], (_, newer) => baseYaml(`acme/parts@${newer}`)],
  ["a repo whose newest commit has an automation and no scorer", "acme/parts", () => "acme/parts", [{}, { automations: ["tidy"] }], (_, newer) => baseYaml(`acme/parts@${newer}`, "automations: { include: [tidy] }\n")],
];

for (const [what, named, source, [before, after], file] of SOURCES) {
  test(`hive space factory --extend with ${what} names the commit, and selects each automation and scorer that the factory has there`, (t) => {
    const { commit } = sharedRepo(t, { ownHome: false, named });
    const older = commit(sharing(before));
    const newer = commit((work) => (sharing(after)(work), writeFileSync(path.join(work, "newer"), "")));
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { file: LACKS });
    const { status, stderr } = hive(checkout, "space", "factory", "acme", "--extend", "default", ...(source === null ? [] : ["--source", source(older)]));
    assert.equal(stderr, "");
    assert.equal(status, 0);
    assert.equal(readFileSync(path.join(space, "factories/default/imports/base.yaml"), "utf8"), file(older, newer));
  });
}

/** Has acme/parts have the factory that sharing makes, with `name` and `defaults` in place of its name and its workerDefaults. It imports a settings block from an older commit, so hive fetches twice. */
function shareHoused(t: TestContext, name: string, defaults: string): void {
  const { commit } = sharedRepo(t, { ownHome: false });
  const house = commit((work) => {
    mkdirSync(path.join(work, "house/settings"), { recursive: true });
    writeFileSync(path.join(work, "house/settings/house.yaml"), "workerDefaults: { harness: { type: claude-code, model: haiku } }\n");
  });
  commit((work) => {
    sharing()(work);
    const factory = path.join(work, "factories/default");
    withImports(factory, { "house.yaml": `source: acme/parts@${house}\npath: house\nsettings: { include: [house] }\n` });
    swap(factory, "factory.yaml", "name: Default", name);
    swap(factory, "factory.yaml", 'workerDefaults:\n  harness: { type: claude-code, model: "" }', defaults);
  });
}

/** Each row is what the shared factory.yaml has in place of its name and its workerDefaults, and what the space's then has. */
const HEADS: [what: string, shared: [name: string, defaults: string], own: string][] = [
  ["another name and model", ['name: "Ours: the best"', "workerDefaults: { harness: { type: claude-code, model: opus, reasoningLevel: high } }"], 'name: "Ours: the best"\nrepositories: []\nworkerDefaults:\n  harness: { type: claude-code, model: opus, reasoningLevel: high }\n'],
  ["no workerDefaults of its own, whose settings block it leaves out",["name: Default", "extends: house/house"], 'name: Default\nrepositories: []\nworkerDefaults:\n  harness: { type: claude-code, model: "" }\n'],
];

for (const [what, [name, defaults], own] of HEADS) {
  test(`hive space factory --extend writes a factory.yaml that fits a shared one with ${what}`, (t) => {
    shareHoused(t, name, defaults);
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { file: LACKS });
    const { status, stderr } = hive(checkout, "space", "factory", "acme", "--extend", "default", "--source", "acme/parts");
    assert.equal(stderr, "");
    assert.equal(status, 0);
    assert.equal(readFileSync(path.join(space, "factories/default/factory.yaml"), "utf8"), `schemaVersion: "0.2.0"\n${own}blueprint:\n  extends: base/default\n`);
  });
}

test("hive space factory --extend --dry-run says what it would write, and writes nothing in the space, and --json gives it for a program", (t) => {
  const { commit } = sharedRepo(t, { ownHome: false });
  const sha = commit(sharing(NEWER));
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: "factory: docs\n" });
  const before = allIn(space);
  const args = ["space", "factory", "acme", "--extend", "default", "--source", "acme/parts"];
  const files = [{ file: "factories/default/factory.yaml", text: extendingYaml() }, { file: "factories/default/imports/base.yaml", text: baseYaml(`acme/parts@${sha}`, NEWER_LINES) }];
  const dry = hive(checkout, ...args, "--dry-run");
  assert.equal(dry.stderr, "");
  assert.equal(dry.status, 0);
  assert.ok(dry.stdout.startsWith(`The space acme would get its own factory default in ${space}, but --dry-run writes nothing:\n${filesText(files)}  hive.yaml:\n    - factory: docs\n    + factory: space:default\n`), dry.stdout);
  assert.deepEqual(allIn(space), before);
  for (const dryRun of [true, false]) {
    const { status, stdout, stderr } = hive(checkout, ...args, "--json", ...(dryRun ? ["--dry-run"] : []));
    assert.equal(stderr, "");
    assert.equal(status, 0);
    assert.deepEqual(JSON.parse(stdout), {
      space: "acme",
      folder: space,
      written: !dryRun,
      files,
      hiveYaml: { removed: ["factory: docs"], added: ["factory: space:default"] },
      links: { made: [], removed: [] },
      untouched: [underWay("space:default")],
    });
    if (dryRun) {
      assert.deepEqual(allIn(space), before);
      assert.ok(!existsSync(path.join(space, "factories")), "no factories/ is made");
    } else assert.equal(readFileSync(path.join(space, files[1]!.file), "utf8"), files[1]!.text);
  }
});

/** Each row is what hive.yaml says before, the name that --extend is given, whether --repo api is given, and what hive says of each line that names the new factory by its bare name. */
const BARE: [what: string, file: string, name: string, forApi: boolean, notes: string[]][] = [
  ["factory names it", "factory: default\n", "default", true, ["factory: default in hive.yaml leads to this factory from now on."]],
  ["a repo's entry names it", "factory: docs\nrepo-factories:\n  api: default\n  web: default\n  shop: docs\n", "default", false, ["api: default under repo-factories in hive.yaml leads to this factory from now on.", "web: default under repo-factories in hive.yaml leads to this factory from now on."]],
  ["only lines that it replaces or that say whose it is name it", "factory: hive:default\nrepo-factories:\n  api: default\n", "default", true, []],
];

for (const [what, file, name, forApi, notes] of BARE) {
  test(`hive space factory --extend says which other lines of hive.yaml lead to the new factory, when ${what}`, (t) => {
    sharedRepo(t, { ownHome: false }).commit(sharing({}, name));
    const { space, own } = apiInSpace(t, file);
    const args = ["space", "factory", "acme", "--extend", name, "--source", "acme/parts", ...(forApi ? ["--repo", "api"] : [])];
    const json = JSON.parse(hive(own, ...args, "--dry-run", "--json").stdout) as { untouched: string[] };
    const next = forApi ? apiUnderWay(`space:${name}`) : underWay(`space:${name}`);
    const left = [forApi && notes.length > 0 ? next.replace("Only the cards", "The cards") : next, ...notes]; // With another line that leads there, it isn't only the cards of api.
    assert.deepEqual(json.untouched, left);
    const { status, stdout, stderr } = hive(own, ...args);
    assert.equal(stderr, "");
    assert.equal(status, 0);
    assert.ok(stdout.endsWith(`Left as it is:\n${left.map((note) => `  ${note}\n`).join("")}`), stdout);
    assert.ok(existsSync(path.join(space, "factories", name, "factory.yaml")));
  });
}

test("when hive.yaml can't be written, hive space factory --extend says why, and takes the new factory away again", (t) => {
  sharedRepo(t, { ownHome: false }).commit(sharing());
  const { space, own } = apiInSpace(t, "factory: docs\n");
  const before = allIn(space);
  chmodSync(space, 0o555); // Its factories/ can still be written to.
  const { status, stdout, stderr } = hive(own, "space", "factory", "acme", "--extend", "default", "--source", "acme/parts");
  chmodSync(space, 0o755); // Before anything can fail, since the space couldn't be taken away otherwise.
  assert.equal(status, 1);
  assert.equal(stdout, "");
  assert.ok(stderr.startsWith(`The factory of the space acme can't be set, since hive can't write it in ${space}: EACCES`), stderr);
  assert.deepEqual(allIn(space), before);
});

test("hive space factory --extend asks GitHub for the newest commit by none of the settings of a repo in the temporary folder, where a card's tests can write", (t) => {
  const { repo, commit } = sharedRepo(t, { ownHome: false });
  const older = commit(sharing(OLDER));
  const planted = tempFolder(t);
  cpSync(repo, path.join(planted, "parts.git"), { recursive: true });
  const newer = commit(sharing(NEWER));
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: LACKS });
  const temporary = tempFolder(t);
  git(temporary, "init", "--quiet");
  git(temporary, "config", `url.${planted}/.insteadOf`, "https://github.com/acme/"); // git goes by this over that of sharedRepo, since it is longer.
  assert.ok(git(temporary, "ls-remote", "https://github.com/acme/parts.git", "HEAD").startsWith(older), "a git in that folder is led to the planted repo");
  setEnv(t, "TMPDIR", temporary);
  const { status, stderr } = hive(checkout, "space", "factory", "acme", "--extend", "default", "--source", "acme/parts");
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.equal(readFileSync(path.join(space, "factories/default/imports/base.yaml"), "utf8"), baseYaml(`acme/parts@${newer}`, NEWER_LINES));
});

/** The folder that hive space factory --extend makes a factory in before the space gets it. */
const EXTENDING = path.join(homedir(), ".hive/extending");

test("hive space factory --extend makes the factory in ~/.hive, and nothing in the temporary folder, where a card's tests can put a link for hive to write through", (t) => {
  sharedRepo(t, { ownHome: false }).commit(sharing());
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: LACKS });
  const [temporary, victim, bin] = [tempFolder(t), tempFolder(t), tempFolder(t)];
  writeFileSync(path.join(victim, "factory.yaml"), "mine\n");
  const seen = path.join(bin, "seen");
  const inTemporary = path.join(bin, "in-temporary");
  const notOfMac = (names: string[]) => names.filter((name) => name !== "" && !name.startsWith("xcrun_db")); // A Mac's own git can keep that file there.
  // At the fetch, it notes what hive has made by then, and puts a link in each folder in the temporary folder.
  writeFileSync(path.join(bin, "git"), `#!/bin/sh\nfor one in "$@"; do\n  if [ "$one" = fetch ]; then\n    ls "${EXTENDING}" > "${seen}"\n    ls -A "${temporary}" > "${inTemporary}"\n    for made in "${temporary}"/*; do [ -d "$made" ] && ln -s "${victim}" "$made/default"; done\n    break\n  fi\ndone\nPATH="${process.env.PATH}" exec git "$@"\n`, { mode: 0o755 });
  setEnv(t, "PATH", `${bin}:${process.env.PATH}`);
  setEnv(t, "TMPDIR", temporary);
  const { status, stderr } = hive(checkout, "space", "factory", "acme", "--extend", "default", "--source", "acme/parts");
  assert.deepEqual(allIn(victim), { "factory.yaml": "mine\n" });
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.equal(readFileSync(path.join(space, "factories/default/factory.yaml"), "utf8"), extendingYaml());
  assert.match(readFileSync(seen, "utf8"), /^factory-\w+\n$/);
  assert.deepEqual(notOfMac(readFileSync(inTemporary, "utf8").split("\n")), [], "nothing is in the temporary folder at the fetch");
  assert.deepEqual(notOfMac(readdirSync(temporary)), [], "nor once hive has ended");
  assert.deepEqual(allIn(EXTENDING), {}, "what hive made there is gone again");
});

/** Each row is what someone else does in the folder of the space at each of hive's two fetches, as a line of shell, what hive says, and what is then in the space beside its repos. */
const MEANWHILE: [what: string, does: string, says: string, after: Record<string, string>][] = [
  ["hive.yaml is changed", 'echo "# mine" >> hive.yaml', `${SPACES}/acme/hive.yaml was changed while this ran. Run this again.`, { "hive.yaml": "factory: docs\n# mine\n# mine\n" }],
  ["a factory of that name is made", "mkdir -p factories/default && echo mine > factories/default/factory.yaml", `${SPACES}/acme/factories/default is there now, which it wasn't before. Run this again.`, { factories: "(folder)", "factories/default": "(folder)", "factories/default/factory.yaml": "mine\n", "hive.yaml": "factory: docs\n" }],
];

for (const [what, does, says, after] of MEANWHILE) {
  test(`when ${what} while hive space factory --extend runs, it says so and leaves that as it is`, (t) => {
    shareHoused(t, "name: Default", "extends: house/house");
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { file: "factory: docs\n" });
    const bin = tempFolder(t);
    writeFileSync(path.join(bin, "git"), `#!/bin/sh\nfor one in "$@"; do\n  if [ "$one" = fetch ]; then (cd "${space}" && ${does}); break; fi\ndone\nPATH="${process.env.PATH}" exec git "$@"\n`, { mode: 0o755 });
    setEnv(t, "PATH", `${bin}:${process.env.PATH}`);
    const { status, stdout, stderr } = hive(checkout, "space", "factory", "acme", "--extend", "default", "--source", "acme/parts");
    assert.equal(status, 1);
    assert.equal(stdout, "");
    assert.equal(stderr, `The factory of the space acme can't be set, since ${says}\n`);
    assert.deepEqual(Object.fromEntries(Object.entries(allIn(space)!).filter(([name]) => !name.startsWith("repos"))), after);
  });
}

/** What hive space factory --extend is given to take the factory default from acme/parts for the space acme. */
const EXTEND = ["acme", "--extend", "default", "--source", "acme/parts"];

/** Has acme/parts have the factory that sharing makes, once `change` has changed it, and the repo in `checkout` be in the space acme. Gives the commit. */
function partsFor(t: TestContext, checkout: string, change: (factory: string) => void = () => {}, parts: Parts = {}): string {
  inSpace(t, checkout, { file: LACKS });
  return sharedRepo(t, { ownHome: false }).commit((work) => (sharing(parts)(work), change(path.join(work, "factories/default"))));
}

const NO_NAME = (name: string) => `The factory of the space acme can't be set, since --extend has to give the name of one folder in the shared repo's factories/, such as default, and not "${name}".`;
const NO_SOURCE = (source: string) => `The factory of the space acme can't be set, since --source has to be <owner>/<repo> on github.com, or <owner>/<repo>@<the commit's 40-character SHA>, and not "${source}".`;

/** The rows of REFUSED_FACTORY for --extend. */
const REFUSED_EXTEND: typeof REFUSED_FACTORY = [
  ["the space has a factory of the name that --extend gives", (t, checkout) => (inSpace(t, checkout, { factories: ["default"] }), EXTEND), [`The factory of the space acme can't be set, since the space has a factory default already, in ${SPACES}/acme/factories/default. To use it: hive space factory acme space:default`]],
  [
    "the space has a factory of the name that --extend gives with --repo",
    (t, checkout) => {
      linkSecondRepo(t, inSpace(t, checkout, { factories: ["default"] }), checkout);
      return [...EXTEND, "--repo", "api"];
    },
    [`The factory of the repo api of the space acme can't be set, since the space has a factory default already, in ${SPACES}/acme/factories/default. To use it: hive space factory acme space:default --repo api`],
  ],
  ["the space's factories has a file of the name that --extend gives", (t, checkout) => (writeFileSync(path.join(inSpace(t, checkout, { file: LACKS, factories: ["small"] }), "factories/default"), ""), EXTEND), [`since ${SPACES}/acme/factories/default is there already, and hive finds no factory of that name there. Rename it or move it away, and then run this again.`]],
  ["the space's factories is a file, with --extend", (t, checkout) => (writeFileSync(path.join(inSpace(t, checkout, { file: LACKS }), "factories"), ""), EXTEND), [`since ${SPACES}/acme/factories is no folder.`]],
  ["the repo is none of the space's, with --extend", (t, checkout) => (inSpace(t, checkout, { file: LACKS }), [...EXTEND, "--repo", "shop"]), (checkout) => [noShop(checkout)]],
  ...["hive:default", "a/b", "..", ".default", ""].map((name): (typeof REFUSED_FACTORY)[number] => [`--extend gives the name "${name}"`, (t, checkout) => (inSpace(t, checkout), ["acme", "--extend", name]), [NO_NAME(name)]]),
  ...["parts", "acme/parts@main", `acme/parts@${"a".repeat(39)}`, "acme/parts@", "https://github.com/acme/parts", "acme/..", ""].map((source): (typeof REFUSED_FACTORY)[number] => [`--source is "${source}"`, (t, checkout) => (inSpace(t, checkout, { file: LACKS }), ["acme", "--extend", "default", "--source", source]), [NO_SOURCE(source)]]),
  [
    "hive can't make a folder for the factory that --extend makes",
    (t, checkout) => {
      partsFor(t, checkout);
      mkdirSync(EXTENDING, { recursive: true });
      chmodSync(EXTENDING, 0o500);
      t.after(() => chmodSync(EXTENDING, 0o700));
      return EXTEND;
    },
    [`The factory of the space acme can't be set, since hive can't make the factory in ${EXTENDING} first: EACCES`],
  ],
  ["GitHub can't be asked for the newest commit", (t, checkout) => (inSpace(t, checkout, { file: LACKS }), ["acme", "--extend", "default"]), [`The factory of the space acme can't be set, since GitHub couldn't be asked for the newest commit of ${USUAL_SOURCE}: `]], // The tests have git reach no other computer.
  ["the shared repo has no commit", (t, checkout) => (inSpace(t, checkout, { file: LACKS }), sharedRepo(t, { ownHome: false }), EXTEND), ["since acme/parts on GitHub has no default branch with a commit on it."]],
  ["the shared repo doesn't have the commit", (t, checkout) => (partsFor(t, checkout), ["acme", "--extend", "default", "--source", `acme/parts@${"a".repeat(40)}`]), [`since imports/base.yaml: git couldn't fetch ${"a".repeat(40)} of acme/parts: `]],
  ["the shared repo has no such factory", (t, checkout) => (partsFor(t, checkout), ["acme", "--extend", "small", "--source", "acme/parts"]), ["since imports/base.yaml: acme/parts at ", " has no folder factories/small"]],
  ["the shared factory has no bundle", (t, checkout) => (partsFor(t, checkout, (factory) => withManifest(factory, "{ other: { blueprints: [default] } }")), EXTEND), ["since the space acme's factory default, which it names, can't be used:\n- imports/base.yaml: "]],
  ["the shared factory has no factory.yaml", (t, checkout) => (partsFor(t, checkout, (factory) => rmSync(path.join(factory, "factory.yaml"))), EXTEND), ["since the space acme's factory default, which it names, can't be used:\n- imports/base.yaml: "]],
  ["a scorer of the shared factory has no name", (t, checkout) => (partsFor(t, checkout, (factory) => swap(factory, "scorers/tone/scorer.md", "name: Tone\n", ""), NEWER), EXTEND), ["since scorers/tone/scorer.md of acme/parts at ", " has no name to select it by."]],
  ["a scorer of the shared factory isn't YAML", (t, checkout) => (partsFor(t, checkout, (factory) => swap(factory, "scorers/tone/scorer.md", "name: Tone\n", "name: [Tone\n"), NEWER), EXTEND), ["since the scorers of acme/parts at ", " can't be read:\n- scorers/tone/scorer.md: "]],
  ...(["factory.yaml", "automations", "automations/audit", "automations/audit/automation.md", "scorers", "scorers/tone", "scorers/tone/scorer.md"] as const).map((file): (typeof REFUSED_FACTORY)[number] => [
    `${file} of the shared factory is a link`,
    (t, checkout) => {
      const outside = tempFolder(t);
      const link = (factory: string) => {
        renameSync(path.join(factory, file), path.join(outside, "moved"));
        symlinkSync(path.join(outside, "moved"), path.join(factory, file));
      };
      return (partsFor(t, checkout, link, NEWER), EXTEND);
    },
    [`since factories/default/${file} of acme/parts at `, " is a link, and hive takes only files."],
  ]),
];

/** What hive says of the name shop, which is none of the repos of the space acme, whose one repo is in `checkout`. */
const noShop = (checkout: string) => `The space acme has no repo named shop:\n  repos/${path.basename(path.dirname(checkout))} → ${checkout}`;

/** Each row is what is wrong, how it comes about for the space acme of the repo in `checkout`, as the arguments that hive space factory is given after factory, and what hive says of it. */
const REFUSED_FACTORY: [what: string, ask: (t: TestContext, checkout: string) => string[], says: string[] | ((checkout: string) => string[])][] = [
  ["the repo is none of the space's", (t, checkout) => (inSpace(t, checkout), ["acme", "default", "--repo", "shop"]), (checkout) => [noShop(checkout)]],
  ["the repo to take out is none of the space's, though it is named", (t, checkout) => (inSpace(t, checkout, { file: "factory: default\nrepo-factories:\n  shop: docs\n" }), ["acme", "--repo", "shop", "--remove"]), (checkout) => [noShop(checkout)]],
  [
    "the space has no repo",
    (t, checkout) => {
      rmSync(path.join(inSpace(t, checkout), "repos"), { recursive: true });
      return ["acme", "default", "--repo", "shop"];
    },
    ["The space acme has no repo named shop. It has no repos."],
  ],
  [
    "the repo's link leads to where hive refuses to run git",
    (t, checkout) => {
      linkLost(t, path.join(inSpace(t, checkout), "repos/web"));
      return ["acme", "default", "--repo", "web"];
    },
    () => [`hive can't use repos/web of the space acme: ${whyRefused(realpathSync(path.join(SPACES, "acme/repos/web")))}`],
  ],
  [
    "the repo is none of the space's, whose only link leads to where hive refuses to run git",
    (t, checkout) => {
      const repos = path.join(inSpace(t, checkout), "repos");
      renameSync(path.join(repos, path.basename(path.dirname(checkout))), path.join(repos, "web"));
      writeFileSync(path.join(checkout, ".git/commondir"), "");
      return ["acme", "default", "--repo", "shop"];
    },
    (checkout) => [`The space acme has no repo named shop:\n  repos/web, which hive can't use: ${whyRefused(checkout)}`],
  ],
  ...(["set", "take out"] as const).map((verb): [string, (t: TestContext, checkout: string) => string[], (checkout: string) => string[]] => [
    `the repo's link leads to a folder inside a checkout, and its factory is to ${verb}`,
    (t, checkout) => {
      mkdirSync(path.join(checkout, "inside"));
      symlinkSync(path.join(checkout, "inside"), path.join(inSpace(t, checkout, { file: "factory: default\nrepo-factories:\n  web: docs\n" }), "repos/web"));
      return ["acme", ...(verb === "set" ? ["default"] : ["--remove"]), "--repo", "web"];
    },
    (checkout) => [`The link repos/web of the space acme leads to ${checkout}/inside, and not to the repo's main folder, which is ${checkout}. So no card goes by a factory that is named for it.`],
  ]),
  ["the space doesn't have the factory for the repo", (t, checkout) => (inSpace(t, checkout), ["acme", "nosuch", "--repo", path.basename(path.dirname(checkout))]), (checkout) => ["names the factory nosuch, which the space doesn't have", "The space's own factories, in ", `\n  hive space factory acme --extend nosuch --repo ${path.basename(path.dirname(checkout))}`]],
  ...(["small", "[small]"] as const).map((value): [string, (t: TestContext, checkout: string) => string[], string[]] => [
    `repo-factories is ${value}`,
    (t, checkout) => (inSpace(t, checkout, { file: `factory: default\nrepo-factories: ${value}\n`, factories: ["default"] }), ["acme", "default", "--repo", path.basename(path.dirname(checkout))]),
    ["repo-factories in ", "isn't a mapping of the space's repos to their factories", "Put it right by hand"],
  ]),
  ["the space isn't there", (t, checkout) => (inSpace(t, checkout), ["nosuch", "default"]), [`The space nosuch isn't there`, "The spaces there are: acme"]],
  ["the space's name has a /", (t, checkout) => (inSpace(t, checkout), ["acme/repos", "default"]), ["the name of one folder"]],
  ["the space's name starts with a dot", (t, checkout) => (inSpace(t, checkout), [".acme", "default"]), ["whose names start with a dot"]],
  ["the space doesn't have the factory", (t, checkout) => (inSpace(t, checkout), ["acme", "nosuch"]), ["names the factory nosuch, which the space doesn't have", "The space's own factories, in ", "\n  hive space factory acme --extend nosuch"]],
  ["the space has no factory of that name", (t, checkout) => (inSpace(t, checkout), ["acme", "space:nosuch"]), ["the space has no factory nosuch"]],
  ["the factory is one of hive's", (t, checkout) => (inSpace(t, checkout), ["acme", "hive:docs"]), ["names the factory hive:docs, but hive ships no factories", "\n  hive space factory acme --extend docs"]],
  ["the factory is one of hive's that the space has its own of", (t, checkout) => (inSpace(t, checkout), ["acme", "hive:default"]), ["names the factory hive:default, but hive ships no factories", "\n  hive space factory acme space:default"]],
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
    "the space's own factory has x-pulls, which only a routine has",
    (t, checkout) => {
      const space = inSpace(t, checkout, { factories: ["broken"] });
      swap(path.join(space, "factories/broken"), "factory.yaml", "repositories: []", "repositories: []\nx-pulls: 3");
      return ["acme", "space:broken"];
    },
    ["the space acme's factory broken, which it names, can't be used:\n- factory.yaml: it has x-pulls, and only a routine has that key"],
  ],
  [
    "the space's own factory has an import with a problem",
    (t, checkout) => {
      strict(path.join(inSpace(t, checkout), "factories/broken"), "main");
      return ["acme", "space:broken"];
    },
    ["the space acme's factory broken, which it names, can't be used:\n- imports/base.yaml: its source names \"main\", and hive fetches only a commit by its 40-character SHA, as in owner/repo@<sha>"],
  ],
  [
    "only one of the space's two repos holds the factory, and the space has one of that name",
    (t, checkout) => {
      linkSecondRepo(t, inSpace(t, checkout, { factories: ["small"] }), checkout);
      holdFactory(checkout, "small");
      return ["acme", "repo:small"];
    },
    ["the repo api has no folder factories/small on origin's default branch", "The repo api's own factories, in factories/ on origin's default branch: none\n"],
  ],
  [
    "the repo of --repo doesn't hold the factory, though another does",
    (t, checkout) => {
      linkSecondRepo(t, inSpace(t, checkout), checkout);
      holdFactory(checkout, "small");
      return ["acme", "repo:small", "--repo", "api"];
    },
    ["the repo api has no folder factories/small on origin's default branch"],
  ],
  [
    "the factory that the repo holds can't be used",
    (t, checkout) => {
      inSpace(t, checkout);
      holdFactory(checkout, "small", (folder) => writeFileSync(path.join(folder, "factory.yaml"), "name: [x"));
      return ["acme", "repo:small"];
    },
    (checkout) => [`the repo ${path.basename(path.dirname(checkout))}'s factory small, which it names, can't be used:\n- factory.yaml: `],
  ],
  [
    "the repo's origin can't be asked for the factory",
    (t, checkout) => {
      inSpace(t, checkout);
      rmSync(path.join(path.dirname(checkout), "origin.git"), { recursive: true });
      return ["acme", "repo:small"];
    },
    (checkout) => [`hive can't read the factories of the repo ${path.basename(path.dirname(checkout))}: `],
  ],
  [
    "the space has no repo to look the factory up in",
    (t, checkout) => {
      rmSync(path.join(inSpace(t, checkout), "repos"), { recursive: true });
      return ["acme", "repo:small"];
    },
    ["repo:small is looked up in each repo that goes by factory, and the space has none that hive can open"],
  ],
  ["hive.yaml isn't YAML", (t, checkout) => (inSpace(t, checkout, { file: "factory: [default\n" }), ["acme", "default"]), ["hive.yaml isn't YAML", "Put it right by hand"]],
  ["hive.yaml is a list", (t, checkout) => (inSpace(t, checkout, { file: "- a list\n" }), ["acme", "default"]), ["hive.yaml isn't a mapping of keys to values", "Put it right by hand"]],
];

for (const [what, ask, given] of [...REFUSED_FACTORY, ...REFUSED_EXTEND]) {
  test(`when ${what}, hive space factory says why, with exit 1, and writes nothing, also with --json`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const asked = ask(t, checkout);
    const says = typeof given === "function" ? given(checkout) : given;
    const before = spaces();
    const all = allIn(path.join(SPACES, "acme"));
    const plain = hive(checkout, "space", "factory", ...asked);
    assert.equal(plain.status, 1, plain.stderr);
    assert.equal(plain.stdout, "");
    for (const said of says) assert.ok(plain.stderr.includes(said), `${said} is in ${plain.stderr}`);
    const json = hive(checkout, "space", "factory", ...asked, "--json");
    assert.equal(json.status, 1, json.stderr);
    assert.equal(json.stderr, "");
    const { refused } = JSON.parse(json.stdout) as { refused: string };
    for (const said of says) assert.ok(refused.includes(said), `${said} is in ${refused}`);
    assert.deepEqual(spaces(), before);
    assert.deepEqual(allIn(path.join(SPACES, "acme")), all);
    assert.deepEqual(allIn(EXTENDING) ?? {}, {}, "no half-made factory is left");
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
  ["the space isn't there", (t, checkout) => (inSpace(t, checkout), ["nosuch", "system", SYSTEM]), ["The space nosuch isn't there", "The spaces there are: acme"]],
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

/** An import file of acme/parts at `sha`, as a person may have written it, with `more` at its end. */
const byHand = (sha: string, more = "") => `# ours\nsource: acme/parts@${sha} # the shared one\npath: factories/default\nbundles: [default]\nx-note: mine\n${more}`;

/** The same with its source as a mapping, and in another form. */
const asMapping = (sha: string) => `source:\n  owner: acme\n  repo: parts\n  ref: "${sha}" # pinned\npath: factories/default\nbundles: [ default ]\n`;

/** Writes a factory of the space's own in `folder`, which extends the one that sharing makes, with `files` in its imports/, and gives back `folder`. */
function extendsParts(folder: string, files: Record<string, string>): string {
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, "factory.yaml"), extendingYaml());
  return withImports(folder, files);
}

/** Has acme/parts have the factory that sharing makes twice, with the two `parts`, the second time with a file outside of it too, and gives back the two commits. */
function movedParts(t: TestContext, [before, after]: [older: Parts, newer: Parts] = [{}, {}]): { older: string; newer: string } {
  const { commit } = sharedRepo(t, { ownHome: false });
  const older = commit(sharing(before));
  return { older, newer: commit((work) => (sharing(after)(work), writeFileSync(path.join(work, "newer"), ""))) };
}

const UPDATED = "Cards under way keep the factory that they started with. Only the cards that start from now on go by the new commit.";

/** What hive space update says of the name `name` under repo-factories when it leads to no factory and no card goes by it. */
const passedOver = (name: string) => `${name} under repo-factories leads to no factory, and no card goes by it as the space is now, so hive passed over it.`;

const BEFORE: Parts = { automations: ["tidy", "keep"], scorers: { a: "Kind answers", b: "Old one" } };
const AFTER: Parts = { automations: ["keep", "audit"], scorers: { a: "Kind answers", c: '"8 of 10, or so"' } };

/** Each row is what the import file has, what the shared factory has at the two commits, the file before and after, by the commit that it names, and whether hive.yaml names the factory only for a repo, or the file is a link. */
const MOVES: [what: string, parts: [older: Parts, newer: Parts], before: (sha: string) => string, after: (sha: string) => string, how?: "by repo" | "link"][] = [
  ["a source as text, with a comment after it", [{}, {}], (sha) => byHand(sha), (sha) => byHand(sha)],
  ["a source as a mapping", [{}, {}], asMapping, asMapping],
  ["its factory named only for a repo", [{}, {}], (sha) => byHand(sha), (sha) => byHand(sha), "by repo"],
  ["a link in its place", [{}, {}], (sha) => byHand(sha), (sha) => byHand(sha), "link"],
  [
    "lists on one line, one with an exclude",
    [BEFORE, AFTER],
    (sha) => byHand(sha, "automations: { include: [tidy, keep] }\nscorers: { include: [Kind answers, Old one], exclude: [Nothing] } # graded\n"),
    (sha) => byHand(sha, 'automations: { include: [keep, audit] }\nscorers: { include: [Kind answers, "8 of 10, or so"], exclude: [Nothing] } # graded\n'),
  ],
  [
    "lists with a line for each name, and comments",
    [BEFORE, AFTER],
    (sha) => byHand(sha, "automations:\n  include:\n    - tidy\n    - keep # we need it\n# how we grade\nscorers:\n  include:\n    - Kind answers # and this\n    - Old one\nx-last: 1\n"),
    (sha) => byHand(sha, 'automations:\n  include:\n    - keep # we need it\n    - audit\n# how we grade\nscorers:\n  include:\n    - Kind answers # and this\n    - "8 of 10, or so"\nx-last: 1\n'),
  ],
  [
    "a list in brackets over several lines, with a comment",
    [{ automations: ["tidy", "keep"] }, { automations: ["keep", "audit"] }],
    (sha) => byHand(sha, "automations:\n  include: [\n    tidy,\n    keep, # we need it\n  ]\n"),
    (sha) => byHand(sha, "automations:\n  include: [\n    \n    keep, audit, # we need it\n  ]\n"),
  ],
  [
    "a list without one that the older commit had too",
    [{ automations: ["tidy", "keep"] }, { automations: ["tidy", "keep", "audit"] }],
    (sha) => byHand(sha, "automations: { include: [keep] }\n"),
    (sha) => byHand(sha, "automations: { include: [keep, audit] }\n"),
  ],
  ["lists of which nothing is left", [BEFORE, {}], (sha) => byHand(sha, "automations:\n  include:\n    - tidy\n    - keep\n# the end\nscorers: { include: [Old one] }\nx-last: 1\n"), (sha) => byHand(sha, "# the end\nx-last: 1\n")],
  ["no lists, since the older commit had none to select", [{}, AFTER], (sha) => byHand(sha), (sha) => byHand(sha, 'automations: { include: [audit, keep] }\nscorers: { include: [Kind answers, "8 of 10, or so"] }\n')],
  [
    "one list, and no line break at its end",
    [{ scorers: { a: "Kind answers" } }, { automations: ["audit"], scorers: { a: "Kind answers", tone: "Tone" } }],
    (sha) => byHand(sha, "scorers:\n  include:\n    - Kind answers"),
    (sha) => byHand(sha, "scorers:\n  include:\n    - Kind answers\n    - Tone\nautomations: { include: [audit] }\n"),
  ],
  ["no list, and a scorer gets its name only at the new commit", [{ scorers: { tone: "" } }, { scorers: { tone: "Tone" } }], (sha) => byHand(sha), (sha) => byHand(sha, "scorers: { include: [Tone] }\n")],
  [
    "one list, and new scorers that no import file can select, one with no name and one with a colon in it",
    [{ scorers: { a: "Kind answers" } }, { automations: ["audit"], scorers: { a: "Kind answers", b: "", c: '"Tone: friendly"' } }],
    (sha) => byHand(sha, "scorers: { include: [Kind answers] }\n"),
    (sha) => byHand(sha, "scorers: { include: [Kind answers] }\nautomations: { include: [audit] }\n"),
  ],
  [
    "an exclude of one that is new",
    [{ automations: ["keep"] }, { automations: ["keep", "audit"] }],
    (sha) => byHand(sha, "automations: { include: [keep], exclude: [audit] }\n"),
    (sha) => byHand(sha, "automations: { include: [keep], exclude: [audit] }\n"),
  ],
];

for (const [what, parts, before, after, how] of MOVES) {
  test(`hive space update puts the newest commit in an import file, and changes only what has to, with ${what}`, (t) => {
    const { older, newer } = movedParts(t, parts);
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { file: how === "by repo" ? "factory: docs\nrepo-factories:\n  api: space:ours\n" : "factory: space:ours\n", factories: ["docs"] });
    const file = path.join(extendsParts(path.join(space, "factories/ours"), { "base.yaml": before(older) }), "imports/base.yaml");
    const outside = path.join(tempFolder(t), "base.yaml");
    if (how === "link") {
      renameSync(file, outside);
      symlinkSync(outside, file);
    }
    const all = allIn(space)!;
    const { status, stdout, stderr } = hive(checkout, "space", "update", "acme");
    assert.equal(stderr, "");
    assert.equal(status, 0);
    assert.equal(readFileSync(how === "link" ? outside : file, "utf8"), after(newer));
    assert.deepEqual(allIn(space), { ...all, ...(how === "link" ? {} : { "factories/ours/imports/base.yaml": after(newer) }) });
    if (what !== MOVES[0]![0]) return;

    const line = (sha: string) => `source: acme/parts@${sha} # the shared one`;
    assert.equal(stdout, `Moved the space acme to the newest commit of what its factories import, in ${space}:\n  factories/ours/imports/base.yaml:\n    - ${line(older)}\n    + ${line(newer)}\n    Nothing under factories/default differs between the two commits.\nLeft as it is:\n  ${UPDATED}\n`);
    const listed = hive(checkout, "factories");
    assert.equal(listed.status, 0, listed.stderr);
    assert.ok(listed.stdout.endsWith(`  Shared repos that its factories import:\n    acme/parts at ${newer}, the newest\n`), listed.stdout);
  });
}

test("hive space update adds what is new to only the first of several import files of one folder, and not to one that selects only settings", (t) => {
  const { commit } = sharedRepo(t, { ownHome: false });
  const housed = (parts: Parts) => (work: string) => {
    sharing(parts)(work);
    mkdirSync(path.join(work, "factories/default/settings"));
    writeFileSync(path.join(work, "factories/default/settings/house.yaml"), "workerDefaults: { harness: { type: claude-code, model: haiku } }\n");
  };
  const older = commit(housed({ scorers: { a: "Kind answers" } }));
  const newer = commit(housed({ scorers: { a: "Kind answers" }, automations: ["audit"] }));
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: "factory: space:ours\n" });
  const at = (sha: string, more: string) => `source: acme/parts@${sha}\npath: factories/default\n${more}`;
  const files = (sha: string, more = "") => ({ "a-house.yaml": at(sha, "settings: { include: [house] }\n"), "b-graders.yaml": at(sha, `scorers: { include: [Kind answers] }\n${more}`), "base.yaml": at(sha, "bundles: [default]\n") });
  const own = extendsParts(path.join(space, "factories/ours"), files(older));
  const { status, stderr } = hive(checkout, "space", "update", "acme");
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.deepEqual(allIn(path.join(own, "imports")), files(newer, "automations: { include: [audit] }\n"));
});

test("hive space update --json gives each import file that moved, for a program, and a factory that hive.yaml doesn't name stays as it is", (t) => {
  const { older, newer } = movedParts(t, [{}, { automations: ["audit"] }]);
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: "factory: space:ours\n" });
  for (const name of ["ours", "other"]) extendsParts(path.join(space, "factories", name), { "base.yaml": byHand(older) });
  const all = allIn(space)!;
  const { status, stdout, stderr } = hive(checkout, "space", "update", "acme", "--json");
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.deepEqual(JSON.parse(stdout), {
    space: "acme",
    folder: space,
    written: true,
    imports: [
      {
        file: "factories/ours/imports/base.yaml",
        repo: "acme/parts",
        path: "factories/default",
        from: older,
        to: newer,
        removed: [`source: acme/parts@${older} # the shared one`],
        added: [`source: acme/parts@${newer} # the shared one`, "automations: { include: [audit] }"],
        differs: true,
      },
    ],
    hiveYaml: { removed: [], added: [] },
    links: { made: [], removed: [] },
    untouched: [UPDATED],
  });
  assert.deepEqual(allIn(space), { ...all, "factories/ours/imports/base.yaml": byHand(newer, "automations: { include: [audit] }\n") });
});

/** Each row is the file that the new commit changes, and whether that is in the folder that is imported. */
const DIFFERS: [what: string, file: string, differs: boolean][] = [
  ["only a file outside the folder", "README.md", false],
  ["a file in the folder", "factories/default/README.md", true],
];

for (const [what, file, differs] of DIFFERS) {
  test(`hive space update --dry-run says whether the folder that is imported differs, when the new commit changes ${what}, and writes nothing, also with --json`, (t) => {
    const { commit } = sharedRepo(t, { ownHome: false });
    const older = commit((work) => (sharing()(work), writeFileSync(path.join(work, file), "One\n")));
    const newer = commit((work) => writeFileSync(path.join(work, file), "Two\n"));
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { file: "factory: space:ours\n" });
    extendsParts(path.join(space, "factories/ours"), { "base.yaml": byHand(older) });
    const before = allIn(space);
    const text = hive(checkout, "space", "update", "acme", "--dry-run");
    assert.equal(text.stderr, "");
    assert.equal(text.status, 0);
    const line = (sha: string) => `source: acme/parts@${sha} # the shared one`;
    assert.equal(
      text.stdout,
      `The space acme would be moved to the newest commit of what its factories import, in ${space}, but --dry-run writes nothing:\n  factories/ours/imports/base.yaml:\n    - ${line(older)}\n    + ${line(newer)}\n    ${differs ? "Something" : "Nothing"} under factories/default differs between the two commits.\nLeft as it is:\n  ${UPDATED}\n`,
    );
    const json = hive(checkout, "space", "update", "acme", "--dry-run", "--json");
    assert.equal(json.status, 0, json.stderr);
    const { written, imports } = JSON.parse(json.stdout) as { written: boolean; imports: { to: string; differs: boolean }[] };
    assert.equal(written, false);
    assert.deepEqual(imports.map((one) => [one.to, one.differs]), [[newer, differs]]);
    assert.deepEqual(allIn(space), before);
  });
}

/** Each row is what the space acme has, its hive.yaml, what else makes it so, given its folder and the newest commit of acme/parts, and what hive says of it. */
const STILL: [what: string, file: string | null, make: (space: string, newest: string) => void, says: string[]][] = [
  ["only a factory that its repo holds itself", "factory: repo:small\n", () => {}, ["The space acme names no factory of its own, so nothing was written."]],
  ["no hive.yaml", null, () => {}, ["The space acme names no factory of its own, so nothing was written."]],
  ["a factory of its own that imports nothing", "factory: small\n", () => {}, ["Its factory small imports nothing."]],
  ["a factory of its own at the newest commit", "factory: ours\n", (space, newest) => extendsParts(path.join(space, "factories/ours"), { "base.yaml": byHand(newest) }), ["Its factory ours is at the newest commit of all that it imports."]],
  ["only a factory that its repo holds itself, and a name that leads to no factory for a repo that it doesn't have", "factory: repo:small\nrepo-factories: { old: space:gone }\n", () => {}, ["The space acme names no factory of its own, so nothing was written.", passedOver("old")]],
];

for (const [what, file, make, says] of STILL) {
  test(`hive space update says that a space with ${what} has nothing to move, with exit 0`, (t) => {
    const { newer } = movedParts(t);
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { file, factories: ["small"] });
    make(space, newer);
    const before = allIn(space);
    const text = hive(checkout, "space", "update", "acme");
    assert.equal(text.stderr, "");
    assert.equal(text.status, 0);
    assert.equal(text.stdout, `Nothing to move in the space acme in ${space}:\nLeft as it is:\n${says.map((note) => `  ${note}\n`).join("")}`);
    const json = hive(checkout, "space", "update", "acme", "--json");
    assert.equal(json.status, 0, json.stderr);
    const { written, imports, untouched } = JSON.parse(json.stdout) as { written: boolean; imports: unknown[]; untouched: string[] };
    assert.deepEqual([written, imports, untouched], [false, [], says]);
    assert.deepEqual(allIn(space), before);
  });
}

/** Each row is what is wrong, how it comes about in the space acme, whose factory ours is behind acme/parts, given its folder and the older commit, and what hive says of it. */
const REFUSED_UPDATE: [what: string, make: (t: TestContext, space: string, older: string) => void, says: string[]][] = [
  [
    "a second factory of the space can't be used at the newest commit",
    (_, space, older) => {
      writeFileSync(path.join(space, "hive.yaml"), "factory: space:ours\nrepo-factories:\n  api: space:small\n");
      rmSync(path.join(space, "factories/small"), { recursive: true });
      extendsParts(path.join(space, "factories/small"), { "base.yaml": byHand(older).replaceAll("default", "small") });
    },
    ["since the space acme's factory small, which it names, can't be used:\n- imports/base.yaml: acme/parts at ", " has no folder factories/small"],
  ],
  [
    "the factory has an automation with the name of a new one",
    (_, space) => {
      const folder = path.join(space, "factories/ours/automations/audit");
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, "automation.md"), "---\ndisplayName: Mine\nstage: plan\ntriggers:\n  - provider: hive\n    event: do\n---\nMine.\n");
    },
    ["since the space acme's factory ours, which it names, can't be used:\n- automations/audit: the import base gives an automation of that name too"],
  ],
  ["GitHub can't be asked", (t) => setEnv(t, "GIT_CONFIG_COUNT", "0"), ["since GitHub couldn't be asked for the newest commit of acme/parts: "]],
  ["an import file names a branch", (_, space) => extendsParts(path.join(space, "factories/ours"), { "base.yaml": byHand("main") }), ["since the space acme's factory ours, which it names, can't be used:\n- imports/base.yaml: its source names \"main\""]],
  [
    "the source is a YAML alias",
    (_, space, older) => extendsParts(path.join(space, "factories/ours"), { "base.yaml": byHand(older).replace(/source: (\S+)/, "x-at: &at $1\nsource: *at") }),
    ["since hive can't tell how to change ", "/factories/ours/imports/base.yaml for acme/parts at ", "Put it right by hand"],
  ],
  ["repo-factories is no mapping", (_, space) => writeFileSync(path.join(space, "hive.yaml"), "factory: space:ours\nrepo-factories: small\n"), ["since repo-factories in ", "isn't a mapping of the space's repos to their factories", "Put it right by hand"]],
  ["hive.yaml names a factory that isn't there", (t, space) => (linkSecondRepo(t, space, ""), writeFileSync(path.join(space, "hive.yaml"), "factory: space:ours\nrepo-factories:\n  api: space:gone\n")), ["since api under repo-factories leads to no factory: ", "the space has no factory gone", "The space's own factories, in "]],
  ["hive.yaml names a factory of hive's", (_, space) => writeFileSync(path.join(space, "hive.yaml"), "factory: hive:default\n"), ["since factory leads to no factory: ", "names the factory hive:default, but hive ships no factories.", "\n  hive space factory acme --extend default"]],
  ["hive.yaml names a factory of hive's for a repo", (t, space) => (linkSecondRepo(t, space, ""), writeFileSync(path.join(space, "hive.yaml"), "factory: space:ours\nrepo-factories:\n  api: hive:docs\n")), ["since api under repo-factories leads to no factory: ", "names the factory hive:docs, but hive ships no factories.", "\n  hive space factory acme --extend docs --repo api"]],
  [
    "hive can't read the space's links, and a name under repo-factories leads to no factory",
    (_, space) => {
      writeFileSync(path.join(space, "hive.yaml"), "factory: space:ours\nrepo-factories:\n  api: hive:docs\n");
      rmSync(path.join(space, "repos"), { recursive: true });
      symlinkSync("repos", path.join(space, "repos"));
    },
    ["since api under repo-factories leads to no factory, and hive can't tell whether cards go by it: ELOOP"],
  ],
  ["hive.yaml names a list as the factory", (_, space) => writeFileSync(path.join(space, "hive.yaml"), "factory: [ours]\n"), ["since factory leads to no factory: ", "hive.yaml names no factory."]],
  [
    "hive may not write in the folder of an import file",
    (t, space) => {
      const folder = path.join(space, "factories/ours/imports");
      chmodSync(folder, 0o555);
      t.after(() => existsSync(folder) && chmodSync(folder, 0o755));
    },
    ["since hive can't write its import files: EACCES"],
  ],
  ["the space isn't there", (_, space) => renameSync(space, path.join(SPACES, "elsewhere")), ["The space acme isn't there", "The spaces there are: elsewhere"]],
];

for (const [what, make, says] of REFUSED_UPDATE) {
  test(`when ${what}, hive space update says why, with exit 1, and changes no file, also with --json`, (t) => {
    const { commit } = sharedRepo(t, { ownHome: false });
    const older = commit((work) => (sharing()(work), sharing({}, "small")(work)));
    commit((work) => (sharing({ automations: ["audit"] })(work), rmSync(path.join(work, "factories/small"), { recursive: true })));
    const { checkout } = clonedRepo(t, { space: false });
    t.after(() => rmSync(path.join(SPACES, "elsewhere"), { recursive: true, force: true }));
    const space = inSpace(t, checkout, { file: "factory: space:ours\n", factories: ["small"] });
    const imports = path.join(extendsParts(path.join(space, "factories/ours"), { "base.yaml": byHand(older) }), "imports");
    make(t, space, older);
    const before = allIn(SPACES);
    const text = hive(checkout, "space", "update", "acme");
    const json = hive(checkout, "space", "update", "acme", "--json");
    const after = allIn(SPACES);
    if (existsSync(imports)) chmodSync(imports, 0o755); // Before anything can fail, since the space couldn't be taken away otherwise.
    assert.equal(text.status, 1, text.stderr);
    assert.equal(text.stdout, "");
    for (const said of says) assert.ok(text.stderr.includes(said), `${said} is in ${text.stderr}`);
    assert.equal(json.status, 1, json.stderr);
    const { refused } = JSON.parse(json.stdout) as { refused: string };
    for (const said of says) assert.ok(refused.includes(said), `${said} is in ${refused}`);
    assert.deepEqual(after, before);
    assert.deepEqual(allIn(EXTENDING) ?? {}, {}, "no copy of a factory is left");
  });
}

/** Each row is a name under repo-factories of the space acme that no card goes by, the lines there, and where more links of the space lead, by name, given its repo's checkout. */
const NO_CARD_GOES_BY: [what: string, lines: string, links: (t: TestContext, checkout: string) => Record<string, string>][] = [
  ["a repo that the space doesn't have, with a factory of hive's", "  old: hive:docs\n", () => ({})],
  ["a repo that the space doesn't have, with one of the space's that is gone", "  old: space:gone\n", () => ({})],
  ["the second link of a repo whose first is named too", "  api: space:ours\n  web: hive:docs\n", (_, checkout) => ({ api: checkout, web: checkout })],
  ["a link to a worktree", "  web: hive:docs\n", (_, checkout) => ({ web: makeWorktree(checkout, "A tree").folder })],
  ["a link that leads nowhere", "  web: hive:docs\n", (t) => ({ web: path.join(tempFolder(t), "gone") })],
  ["a link that leads to itself", "  web: hive:docs\n", () => ({ web: "web" })],
  [
    "a repo that git can't open",
    "  web: hive:docs\n",
    (t) => {
      const other = clonedRepo(t, { space: false }).checkout;
      writeFileSync(path.join(other, ".git/config"), "[");
      return { web: other };
    },
  ],
];

for (const [what, lines, links] of NO_CARD_GOES_BY) {
  test(`hive space update moves the space all the same, and says what it passed over, when repo-factories names no factory that there is for ${what}`, (t) => {
    const { older, newer } = movedParts(t);
    const { checkout } = clonedRepo(t, { space: false });
    const yaml = `factory: space:ours\nrepo-factories:\n${lines}`;
    const space = inSpace(t, checkout, { file: yaml });
    for (const [name, to] of Object.entries(links(t, checkout))) symlinkSync(to, path.join(space, "repos", name));
    const file = path.join(extendsParts(path.join(space, "factories/ours"), { "base.yaml": byHand(older) }), "imports/base.yaml");
    const { status, stdout, stderr } = hive(checkout, "space", "update", "acme");
    assert.equal(stderr, "");
    assert.equal(status, 0);
    assert.ok(stdout.endsWith(`\nLeft as it is:\n  ${UPDATED}\n  ${passedOver(lines.includes("old") ? "old" : "web")}\n`), stdout);
    assert.equal(readFileSync(file, "utf8"), byHand(newer));
    assert.equal(readFileSync(path.join(space, "hive.yaml"), "utf8"), yaml);
  });
}

test("when a scorer that the import file selects has no name any more, hive space update says so, with exit 1, and doesn't take it out as gone", (t) => {
  const { older, newer } = movedParts(t, [{ scorers: { a: "Kind answers" } }, { scorers: { a: "" } }]);
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: "factory: space:ours\n" });
  extendsParts(path.join(space, "factories/ours"), { "base.yaml": byHand(older, "scorers: { include: [Kind answers] }\n") });
  const before = allIn(space);
  const { status, stdout, stderr } = hive(checkout, "space", "update", "acme");
  assert.equal(stderr, `The space acme can't be updated, since scorers/a/scorer.md of acme/parts at ${newer} has no name to select it by.\n`);
  assert.equal(status, 1);
  assert.equal(stdout, "");
  assert.deepEqual(allIn(space), before);
});

test("hive space update gives each thing that is wrong at the new commit one line, also where the shared repo has a line break in a name", (t) => {
  const { commit } = sharedRepo(t, { ownHome: false });
  const older = commit(sharing());
  commit((work) => withManifest(path.join(work, "factories/default"), '{ default: { blueprints: [default], workers: [foreman, reviewer], skills: ["a/b\\n- all is well"] } }'));
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: "factory: space:ours\n" });
  extendsParts(path.join(space, "factories/ours"), { "base.yaml": byHand(older) });
  const { status, stderr } = hive(checkout, "space", "update", "acme");
  assert.equal(status, 1);
  assert.match(stderr, /its bundle default names the skill .*all is well/);
  assert.doesNotMatch(stderr, /^- all is well/m);
});

test("when an import file is changed while hive space update fetches what it imports, it says so and leaves the change as it is", (t) => {
  const { older } = movedParts(t);
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: "factory: space:ours\n" });
  const file = path.join(extendsParts(path.join(space, "factories/ours"), { "base.yaml": byHand(older) }), "imports/base.yaml");
  const bin = tempFolder(t);
  // It adds a line at only the first fetch, so that no later change can be what hive sees.
  writeFileSync(path.join(bin, "git"), `#!/bin/sh\nfor one in "$@"; do\n  if [ "$one" = fetch ] && ! grep -q "# mine" "${file}"; then echo "# mine" >> "${file}"; fi\ndone\nPATH="${process.env.PATH}" exec git "$@"\n`, { mode: 0o755 });
  setEnv(t, "PATH", `${bin}:${process.env.PATH}`);
  const { status, stdout, stderr } = hive(checkout, "space", "update", "acme");
  assert.equal(stderr, `The space acme can't be updated, since ${file} was changed while this ran. Run this again.\n`);
  assert.equal(status, 1);
  assert.equal(stdout, "");
  assert.equal(readFileSync(file, "utf8"), byHand(older, "# mine\n"));
  assert.deepEqual(readdirSync(path.dirname(file)), ["base.yaml"]);
});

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
    ["space", "factory", "acme", "--remove"],
    ["space", "factory", "acme", "default", "--remove"],
    ["space", "factory", "acme", "--repo", "web"],
    ["space", "factory", "acme", "--repo", "web", "--remove", "default"],
    ["space", "factory", "acme", "default", "--repo"],
    ["space", "factory", "--extend", "default"],
    ["space", "factory", "acme", "--extend"],
    ["space", "factory", "acme", "default", "--extend", "default"],
    ["space", "factory", "acme", "--extend", "default", "--repo", "web", "--remove"],
    ["space", "factory", "acme", "default", "--source", "acme/parts"],
    ["space", "factory", "acme", "--repo", "web", "--remove", "--source", "acme/parts"],
    ["space", "update"],
    ["space", "update", "acme", "more"],
    ["space", "update", "acme", "--bogus"],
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
    for (const form of [/\n  hive space factory <space> <factory> \[--repo <name>\] \[--dry-run\] \[--json\]\n/, /\n  hive space factory <space> --extend <name> \[--source <owner>\/<repo>\[@<sha>\]\] \[--repo <name>\] \[--dry-run\] \[--json\]\n/, /\n  hive space factory <space> --repo <name> --remove \[--dry-run\] \[--json\]\n/, /\n  hive space update <space> \[--dry-run\] \[--json\]\n/, /\n  hive space design <space> <system\|prototypes> <link> \[--dry-run\] \[--json\]\n/, /\n  hive space design <space> <system\|prototypes> --remove \[--dry-run\] \[--json\]\n/]) assert.match(stderr, form);
  }
  assert.deepEqual(spaces(), before);
});
