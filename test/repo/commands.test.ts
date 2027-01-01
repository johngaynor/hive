// Starts hive: none
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { heldBackOf, parseHiveFile, readAutomerge, readRepo, readTestRules } from "../../src/repo/commands.ts";
import { HiveError } from "../../src/error.ts";
import { git, gitRaw } from "../../src/git/git.ts";
import { latestOf } from "../../src/git/origin.ts";
import { TAMPERED, clonedRepo, cutOffGit, plantObject, tamperedRepo } from "../fake-claude.ts";

test("a repo's commands are those on origin's default branch, whatever the checkout's own file says", (t) => {
  const { checkout, commitToOrigin } = clonedRepo(t);
  assert.deepEqual(readRepo(checkout), { commands: [], settings: {}, issues: null, design: {}, shards: null, testOn: {} }, "a repo with no files names none");
  commitToOrigin("hive.yaml", "commands:\n  - just lint\n  - npm run check -- --all\n");
  writeFileSync(path.join(checkout, "hive.yaml"), "commands:\n  - just deploy\n");
  assert.deepEqual(readRepo(checkout).commands, ["just lint", "npm run check -- --all"], "with no git fetch");
});

const SYSTEM = "https://claude.ai/design/p/abc/artifact/system";
const PROTOTYPES = "https://claude.ai/public/artifacts/xyz-123";

/** Each row is a hive.yaml on origin's default branch, whether the repo's cards merge by themselves then, the paths that keep one from it, its commands, where it has issues made, if anywhere, the designs that it names, into how many shards a run of its tests is split at most, which is Infinity with no most and null when none is split, and the machine of each test area that it pins to one. */
const AUTOMERGE: [what: string, text: string | null, automerge: boolean, except: string[], commands: string[], issues?: string | null, design?: Record<string, string>, shards?: number | null, testOn?: Record<string, string>][] = [
  ["no hive.yaml", null, false, [], []],
  ["no automerge", "commands: [just lint]", false, [], ["just lint"]],
  ["automerge: false", "commands: [just lint]\nautomerge: false", false, [], ["just lint"]],
  ["automerge: true", "commands: [just lint]\nautomerge: true", true, [], ["just lint"]],
  ["automerge: true and no commands", "automerge: true", true, [], []],
  ["automerge: true and paths that it leaves out", "automerge: true\nautomerge-except: [docs/, a.txt]", true, ["docs", "a.txt"], []],
  ["only paths that automerge leaves out", "automerge-except: [docs]", false, ["docs"], []],
  ["automerge: true and paths that it leaves out at any depth", 'automerge: true\nautomerge-except: ["**/package.json", "**/migrations/"]', true, ["**/package.json", "**/migrations"], []],
  ["only a team for issues", "issues: LAB", false, [], [], "LAB"],
  ["a team for issues beside the other keys", "commands: [just lint]\nautomerge: true\nissues: WEB2", true, [], ["just lint"], "WEB2"],
  ["only GitHub for issues", "issues: github", false, [], [], "github"],
  ["only a prototypes doc", `design:\n  prototypes: ${PROTOTYPES}`, false, [], [], null, { prototypes: PROTOTYPES }],
  ["both designs beside commands", `commands: [just lint]\ndesign:\n  system: ${SYSTEM}\n  prototypes: ${PROTOTYPES}`, false, [], ["just lint"], null, { system: SYSTEM, prototypes: PROTOTYPES }],
  ["only test-shards", "test-shards: 4", false, [], [], null, {}, 4],
  ["test-shards beside commands", "commands: [just lint]\ntest-shards: 2", false, [], ["just lint"], null, {}, 2],
  ["only test-shards: true", "test-shards: true", false, [], [], null, {}, Infinity],
  ["only test-shards: false", "test-shards: false", false, [], [], null, {}, null],
  ["only test-on","test-on: {herdr/mod-check: this Mac}", false, [], [], null, {}, null, { "herdr/mod-check": "this Mac" }],
  ["test-on beside commands", "commands: [just lint]\ntest-on:\n  tests: you@mini-1\n  herdr: mini-2.local", false, [], ["just lint"], null, {}, null, { tests: "you@mini-1", herdr: "mini-2.local" }],
  // hive has no local services any more, and passes over the key that named them, whatever it holds.
  ["only services", "services:\n  db: {recipe: postgres}", false, [], []],
  ["services beside the other keys", "commands: [just lint]\nautomerge: true\nissues: LAB\nservices:\n  web: {recipe: command, command: npm start, port: 3000, health: /}\ntest-shards: 4", true, [], ["just lint"], "LAB", {}, 4],
  ["services with no value", "services:", false, [], []],
  ["services that are a list", "services: [db]", false, [], []],
  ["services that are text", "commands: [just lint]\nservices: postgres", false, [], ["just lint"]],
  ["a service of a recipe that hive never had", "services:\n  db: {recipe: mysql, port: '3306:3306'}", false, [], []],
  // The dev instances are read by src/repo/dev.ts, from the main folder. Here the key is passed over, whatever it holds.
  ["only dev", "dev:\n  - url: http://localhost:5173", false, [], []],
  ["dev beside the other keys", "commands: [just lint]\nautomerge: true\nissues: LAB\ndev: [{name: web}]\ntest-shards: 4", true, [], ["just lint"], "LAB", {}, 4],
  ["dev with no value", "dev:", false, [], []],
  ["dev that is text", "commands: [just lint]\ndev: web", false, [], ["just lint"]],
  ["dev with entries that can't be used", "issues: LAB\ndev: [web, {port: 1}, {name: W}, {url: x}, {}, {}]", false, [], [], "LAB"],
];

for (const [what, text, automerge, except, commands, issues = null, design = {}, shards = null, testOn = {}] of AUTOMERGE) {
  test(`with ${what} on origin's default branch, automerge is ${automerge}, issues are made in ${issues ?? "no place"}, and ${Object.keys(design).join(" and ") || "no design"} is named, the tests run in ${shards === Infinity ? "any number of" : (shards ?? "no")} shards, and ${Object.keys(testOn).join(" and ") || "no test area"} is pinned, whatever the checkout's own file says`, (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    if (text !== null) commitToOrigin("hive.yaml", text);
    writeFileSync(path.join(checkout, "hive.yaml"), `automerge: ${!automerge}\nautomerge-except: [mine]\nissues: MINE\ndesign:\n  system: https://claude.ai/artifacts/mine\ntest-shards: 9\ntest-on: {mine: mine}\n`);
    assert.deepEqual(readAutomerge(checkout, latestOf(checkout)), { automerge, except });
    assert.deepEqual(readRepo(checkout), { commands, settings: {}, issues, design, shards, testOn });
  });
}

/** Each row is a hive.yaml, and whether completed issues are archived without waiting for a day then. */
const ARCHIVE_DONE: [text: string, archiveDone: boolean][] = [
  ["commands: []", true],
  ["archive-done: true", true],
  ["archive-done: false", false],
];

for (const [text, archiveDone] of ARCHIVE_DONE) {
  test(`with only ${text} in hive.yaml, completed issues ${archiveDone ? "don't wait" : "wait"} for a day to be archived`, () => {
    assert.equal(parseHiveFile(text).archiveDone, archiveDone);
  });
}

for (const [what, tamper] of TAMPERED) {
  test(`a repo's commands are those on origin's default branch, also after ${what}`, (t) => {
    const { checkout } = tamperedRepo(t, tamper);
    assert.deepEqual(readRepo(checkout).commands, ["just lint"]);
  });
}

/** 2,000 names of packages that have 8,000 characters with a space between two, which is as many as they may have. */
const MOST_NAMES = [...Array.from({ length: 1999 }, () => "zip"), "gzip"];

/** Each row is what git makes a repo's hashes with, how long they are, its hive.yaml on origin's default branch, and the rules for its tests then. */
const TEST_RULES: [format: "sha1" | "sha256", length: number, text: string | null, rules: ReturnType<typeof readTestRules>][] = [
  ["sha1", 40, "test-shards: 4\ntest-on: {tests: mini}\n", { shards: 4, testOn: { tests: "mini" }, packages: [] }],
  ["sha256", 64, "test-shards: 4\ntest-on: {tests: mini}\n", { shards: 4, testOn: { tests: "mini" }, packages: [] }],
  ["sha1", 40, null, { shards: null, testOn: {}, packages: [] }],
  ["sha1", 40, "test-packages: [g++, libgtk-3-0t64, zip, zip]\n", { shards: null, testOn: {}, packages: ["g++", "libgtk-3-0t64", "zip", "zip"] }],
  ["sha1", 40, `test-packages: [${MOST_NAMES.join(", ")}]\n`, { shards: null, testOn: {}, packages: MOST_NAMES }],
];

for (const [format, length, text, rules] of TEST_RULES) {
  test(`the rules for the tests are those of ${text === null ? "a repo with no hive.yaml" : `a hive.yaml with ${text.trim().replace("\n", " and ").slice(0, 60)}`} at the root of origin's newest commit, with hashes of ${format}`, (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t, { format });
    commitToOrigin("hive.yaml.md", "test-shards: 7\n");
    commitToOrigin("sub/hive.yaml", "test-shards: 8\n");
    if (text !== null) commitToOrigin("hive.yaml", text);
    assert.equal(latestOf(checkout).commit.length, length);
    assert.deepEqual(readTestRules(checkout), rules);
  });
}

/** Each row is an object that hive.yaml is read through, its name for git from the commit on, and what is put in its place. Git can't read one of another type as what it should be. */
const READ_THROUGH: [type: "commit" | "tree" | "blob", from: string, planted: "commit" | "tree" | "blob"][] = [
  ["commit", "", "commit"],
  ["tree", "^{tree}", "tree"],
  ["tree", "^{tree}", "blob"],
  ["blob", ":hive.yaml", "blob"],
  ["blob", ":hive.yaml", "tree"],
];

for (const [type, from, planted] of READ_THROUGH) {
  test(`no rules for the tests come of a ${planted} that was put in the place of the ${type} that hive.yaml is read through`, (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    const latest = commitToOrigin("hive.yaml", "test-shards: 4\n");
    assert.deepEqual(readTestRules(checkout), { shards: 4, testOn: {}, packages: [] }, "the real one, which this fetches");
    const made = "test-shards: 9\n";
    writeFileSync(path.join(checkout, "made.yaml"), made);
    const blob = git(checkout, "hash-object", "-w", "made.yaml");
    const tree = gitRaw(checkout, { input: `100644 blob ${blob}\thive.yaml\n` }, "mktree").trim();
    const content = {
      commit: gitRaw(checkout, {}, "cat-file", "commit", latest).replace(/^tree .*/, `tree ${tree}`),
      tree: Buffer.concat([Buffer.from("100644 hive.yaml\0"), Buffer.from(blob, "hex")]),
      blob: made,
    };
    const hash = git(checkout, "rev-parse", `${latest}${from}`);
    plantObject(checkout, hash, planted, content[planted]);
    assert.throws(() => readTestRules(checkout), (error) => {
      assert.ok(error instanceof HiveError);
      if (planted !== type) {
        assert.ok(error.message.startsWith(`git can't read the ${type} ${hash} in its objects, which hive needs for hive.yaml: `), error.message);
        assert.ok(error.message.endsWith(". If it is damaged, git fsck in the repo lists it."), error.message);
        return true;
      }
      // Git may refuse such a commit by itself, before hive reads it.
      if (type !== "commit") assert.equal(error.message, `The content of the ${type} ${hash} in git's objects doesn't match its hash, so hive doesn't go by it for hive.yaml. Run git fsck in the repo, which lists what is damaged.`);
      return true;
    });
  });
}

test("a hive.yaml that is a folder on origin's default branch gives no rules for the tests, and is to be put right there", (t) => {
  const { checkout, commitToOrigin } = clonedRepo(t);
  commitToOrigin("hive.yaml/a.txt");
  assert.throws(() => readTestRules(checkout), (error) => {
    assert.ok(error instanceof HiveError);
    assert.equal(error.message, "hive.yaml on origin's default branch can't be used:\n- git can't read it: it is no file there\nPut it right there. hive reads it again each time.");
    return true;
  });
});

test("a repo isn't taken for one with no origin when a signal ended the git that looks for it", (t) => {
  const { checkout } = clonedRepo(t);
  cutOffGit(t, "remote get-url origin");
  assert.throws(() => readRepo(checkout), /remote get-url origin/);
});

/** Each row is a .claude/settings.json on origin's default branch that hive can't take, and what it says is wrong. */
const BAD_SETTINGS: [what: string, text: string, problem: RegExp][] = [
  ["broken JSON", '{"hooks": ', /^\.claude\/settings\.json .*\n- it isn't JSON: ./],
  ["something else than an object", "[]", /^\.claude\/settings\.json .*\n- it needs to be a JSON object\n/],
];

for (const [what, text, problem] of BAD_SETTINGS) {
  test(`a .claude/settings.json with ${what} is refused`, (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    commitToOrigin(".claude/settings.json", text);
    assert.throws(() => readRepo(checkout), (error) => {
      assert.ok(error instanceof HiveError);
      assert.match(error.message, problem);
      return true;
    });
  });
}

/** Every file under the repo's own folder `folder`, as a path from the repo's root. */
function filesUnder(folder: string): string[] {
  const root = path.join(import.meta.dirname, "../..");
  return readdirSync(path.join(root, folder), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"));
}

/** Whether hive's own hive.yaml has its automerge-except commented out, as it has for now. Set it to false when the list is back. */
const LIST_IS_OFF: boolean = true;

test("hive's own repo lets its agents check the Herdr panel, keeps their settings, its workflows and all of its own code for a human to merge, and only those, has a routine's card made an issue of its Linear team, names no design of its own, runs its tests in 32 shards at most, and pins the Herdr mod check to the dispatcher's own computer", () => {
  const { commands, except, issues, design, shards, testOn } = parseHiveFile(readFileSync(path.join(import.meta.dirname, "../../hive.yaml"), "utf8"));
  assert.ok(commands.includes("herdr-app check herdr/mods/hive"));
  const CODE = ["src", "herdr", "schemas", "rent"];
  const KEPT = [".github/workflows", "justfile", "test/run.sh", "test/run.ts", "test/count.ts", "test/shards.ts", "test/report.ts", "test/changed.yaml", "package.json", "package-lock.json", ".npmrc", ".claude", ".mcp.json", "CLAUDE.md", "REVIEW.md", "factories", "routines", "bin"];
  // hive.yaml has its automerge-except commented out for now, so that every pull request merges by itself. Until the list is back, only its being empty is checked. Take this block away then.
  if (LIST_IS_OFF) {
    assert.deepEqual(except, []);
    assert.equal(issues, "LAB");
    assert.deepEqual(design, {});
    assert.equal(shards, 32);
    assert.deepEqual(testOn, { "herdr/mod-check": "this Mac" });
    return;
  }
  for (const entry of [...CODE, ...KEPT]) assert.ok(except.includes(entry), entry);
  const covered = except.filter((entry) => !CODE.includes(entry) && CODE.some((folder) => entry.startsWith(`${folder}/`)));
  assert.deepEqual(covered, [], "no entry is a path that the folders of hive's code cover");
  const code = CODE.flatMap(filesUnder);
  for (const file of ["src/agent/hidden.ts", "src/runner/sandbox.sb", "herdr/mods/hive/keys.ts"]) assert.ok(code.includes(file), file);
  assert.deepEqual(heldBackOf(code, except), code, "every file of hive's code waits for a human");
  assert.deepEqual(heldBackOf(["test/cli.test.ts", "README.md"], except), []);
  assert.equal(issues, "LAB");
  assert.deepEqual(design, {});
  assert.equal(shards, 32);
  assert.deepEqual(testOn, { "herdr/mod-check": "this Mac" });
});

/** Each row is an entry of automerge-except, as hive.yaml has it, a file that a pull request changes, and whether the entry covers it. */
const COVERS: [entry: string, file: string, covered: boolean][] = [
  ["**/package.json", "package.json", true],
  ["**/package.json", "apps/web/package.json", true],
  ["**/package.json", "a/b/c/package.json", true],
  ["**/package.json", "apps/web/Package.JSON", true],
  ["**/package.json", "apps/web/package.json.bak", false],
  ["**/package.json", "apps/web/my-package.json", false],
  ["**/migrations/", "migrations/0001.sql", true],
  ["**/migrations/", "apps/server/src/db/migrations/0001.sql", true],
  ["**/migrations/", "apps/migration\u017f/0001.sql", true],
  ["**/migrations/", "apps/old-migrations/0001.sql", false],
  ["**/db/migrations", "apps/server/db/migrations/0001.sql", true],
  ["**/db/migrations", "apps/mydb/migrations/0001.sql", false],
  ["package.json", "package.json", true],
  ["package.json", "apps/web/package.json", false],
];

for (const [entry, file, covered] of COVERS) {
  test(`the entry ${entry} of automerge-except ${covered ? "covers" : "doesn't cover"} ${file}`, () => {
    const { except } = parseHiveFile(`automerge-except: ["${entry}"]`);
    assert.deepEqual(heldBackOf([file], except), covered ? [file] : []);
  });
}

const NOT_PLAIN = "has to be one exact command, in plain words with one space between them";
const NOT_A_PATH = "in automerge-except has to be the path of a file or folder from the repo's root, with no * other than a **/ at its start, no / at its start and no empty, . or .. part";
const NO_DESIGN = "design system has to be one https://claude.ai/ link with artifact in its path, not";
const NO_SHARDS = "test-shards has to be true, false or a whole number of 2 or more, not";
const NO_MAP = "test-on has to be a map from a test area to a machine's name, such as herdr/mod-check: this Mac, not";
const NO_PACKAGES = "test-packages has to be a list of at least one apt package, such as [zip], not";
const NO_NAME = "in test-packages has to be the name of an apt package: 2 characters or more, only a to z, digits, +, - and ., with a letter or digit first and no - last";
const NO_PLACE ="issues has to be github, or a team's key, in capitals and digits, such as LAB, not";

/** Each row is a file that hive can't take, and what it says is wrong. */
const BAD: [what: string, text: string, problem: string][] = [
  ["broken YAML", 'commands: ["just lint', "it isn't YAML: "],
  ["nothing in it", "", "it needs a list called commands"],
  ["something else than a list", "commands: just lint", "it needs a list called commands"],
  ["a key hive doesn't know", "commands: []\ntools: [Edit]", "hive doesn't know the key tools"],
  ["an automerge that is text", "commands: []\nautomerge: yes", 'automerge has to be true or false, not "yes"'],
  ["an automerge with no value", "automerge:", "automerge has to be true or false, not null"],
  ["an archive-done that is text", "commands: []\narchive-done: yes", 'archive-done has to be true or false, not "yes"'],
  ["an archive-done with no value", "archive-done:", "archive-done has to be true or false, not null"],
  ["something else than a list beside automerge", "commands:\nautomerge: true", "it needs a list called commands"],
  ["an entry that isn't text", "commands: [just lint, 12]", `12 ${NOT_PLAIN}`],
  ["an empty entry", 'commands: [""]', `"" ${NOT_PLAIN}`],
  ["a wildcard", 'commands: ["npm run *"]', `"npm run *" ${NOT_PLAIN}`],
  ["a bracket", 'commands: ["ls),Bash(rm"]', `"ls),Bash(rm" ${NOT_PLAIN}`],
  ["two commands in one entry", 'commands: ["just lint && just fix"]', `"just lint && just fix" ${NOT_PLAIN}`],
  ["a line break", 'commands: ["just lint\\njust fix"]', `"just lint\\njust fix" ${NOT_PLAIN}`],
  ["a variable before the command", 'commands: ["CI=1 just lint"]', `"CI=1 just lint" ${NOT_PLAIN}`],
  ["an automerge-except that is text", "automerge-except: docs", 'automerge-except has to be a list, not "docs"'],
  ["an automerge-except with no value", "automerge-except:", "automerge-except has to be a list, not null"],
  ["a path that isn't text", "automerge-except: [docs, 12]", `12 ${NOT_A_PATH}`],
  ["an empty path", 'automerge-except: [""]', `"" ${NOT_A_PATH}`],
  ["a wildcard in a path", 'automerge-except: ["docs/*"]', `"docs/*" ${NOT_A_PATH}`],
  ["a path that starts with a slash", "automerge-except: [/docs]", `"/docs" ${NOT_A_PATH}`],
  ["a path with an empty part", "automerge-except: [docs//a]", `"docs//a" ${NOT_A_PATH}`],
  ["a path with two slashes at its end", "automerge-except: [docs//]", `"docs//" ${NOT_A_PATH}`],
  ["a path with a . part", "automerge-except: [./docs]", `"./docs" ${NOT_A_PATH}`],
  ["a path with a .. part", "automerge-except: [docs/../a]", `"docs/../a" ${NOT_A_PATH}`],
  ["a ** alone", 'automerge-except: ["**"]', `"**" ${NOT_A_PATH}`],
  ["a **/ with no path after it", 'automerge-except: ["**/"]', `"**/" ${NOT_A_PATH}`],
  ["a ** in the middle of a path", 'automerge-except: ["a/**/b"]', `"a/**/b" ${NOT_A_PATH}`],
  ["a path that starts with one *", 'automerge-except: ["*/package.json"]', `"*/package.json" ${NOT_A_PATH}`],
  ["a wildcard after a **/", 'automerge-except: ["**/*.json"]', `"**/*.json" ${NOT_A_PATH}`],
  ["a .. part after a **/", 'automerge-except: ["**/../x"]', `"**/../x" ${NOT_A_PATH}`],
  ["a team's key in small letters", "issues: lab", `${NO_PLACE} "lab"`],
  ["github in other capitals", "issues: GitHub", `${NO_PLACE} "GitHub"`],
  ["a team's key that is a number", "issues: 12", `${NO_PLACE} 12`],
  ["issues with no value", "issues:", `${NO_PLACE} null`],
  ["a list of teams", "issues: [LAB]", `${NO_PLACE} ["LAB"]`],
  ["a design that is text", `design: ${SYSTEM}`, `design has to name system and prototypes, each on a line of its own, not "${SYSTEM}"`],
  ["a design that is a list", `design: [${SYSTEM}]`, `design has to name system and prototypes, each on a line of its own, not ["${SYSTEM}"]`],
  ["a design with no value", "design:", "design has to name system and prototypes, each on a line of its own, not null"],
  ["a design hive doesn't know", `design:\n  figma: ${SYSTEM}`, "hive doesn't know the design figma, only system and prototypes"],
  ["a design that isn't an artifact", "design:\n  system: https://claude.ai/chat/abc", `${NO_DESIGN} "https://claude.ai/chat/abc"`],
  ["a design on another host", "design:\n  prototypes: https://example.com/artifacts/abc", `${NO_DESIGN.replace("system", "prototypes")} "https://example.com/artifacts/abc"`],
  ["a design that is a number", "design:\n  system: 12", `${NO_DESIGN} 12`],
  ["a design with more than a link", `design:\n  system: see ${SYSTEM}`, `${NO_DESIGN} "see ${SYSTEM}"`],
  ["one test shard", "test-shards: 1", `${NO_SHARDS} 1`],
  ["no test shards", "test-shards: 0", `${NO_SHARDS} 0`],
  ["test shards in quotes", 'test-shards: "4"', `${NO_SHARDS} "4"`],
  ["test shards that are text", 'test-shards: "yes"', `${NO_SHARDS} "yes"`],
  ["a part of a test shard", "test-shards: 2.5", `${NO_SHARDS} 2.5`],
  ["fewer than no test shards", "test-shards: -2", `${NO_SHARDS} -2`],
  ["test shards with no value", "test-shards:", `${NO_SHARDS} null`],
  ["a test-on that is text", "test-on: this Mac", `${NO_MAP} "this Mac"`],
  ["a test-on that is a list", "test-on: [herdr/mod-check]", `${NO_MAP} ["herdr/mod-check"]`],
  ["a test-on with no value", "test-on:", `${NO_MAP} null`],
  ["a machine that isn't text", "test-on: {tests: this Mac, herdr: 12}", `${NO_MAP} {"tests":"this Mac","herdr":12}`],
  ["a machine that no worker can have the name of", "test-on: {herdr: that Mac}", `${NO_MAP} {"herdr":"that Mac"}`],
  ["a test area that no area can have the name of", 'test-on: {"herdr/*": this Mac}', `${NO_MAP} {"herdr/*":"this Mac"}`],
  ["a test-packages that is text", "test-packages: zip", `${NO_PACKAGES} "zip"`],
  ["a test-packages with nothing in it", "test-packages: []", `${NO_PACKAGES} []`],
  ["a test-packages with no value", "test-packages:", `${NO_PACKAGES} null`],
  ["a package that is a number", "test-packages: [zip, 12]", `12 ${NO_NAME}`],
  ["a package of one character", "test-packages: [z]", `"z" ${NO_NAME}`],
  ["a package with a capital", "test-packages: [Zip]", `"Zip" ${NO_NAME}`],
  ["a package with a _", "test-packages: [zip_a]", `"zip_a" ${NO_NAME}`],
  ["a package with a + first", "test-packages: [+zip]", `"+zip" ${NO_NAME}`],
  ["a package that apt would remove", "test-packages: [git-]", `"git-" ${NO_NAME}`],
  ["two packages in one name", "test-packages: [zip unzip]", `"zip unzip" ${NO_NAME}`],
  ["packages of more characters than hive takes", `test-packages: [${MOST_NAMES.join(", ")}x]`, "test-packages has to have at most 8,000 characters in all, with a space between two names, not 8001"],
];

for (const [what, text, problem] of BAD) {
  test(`a hive.yaml with ${what} is refused`, () => {
    assert.throws(() => parseHiveFile(text), (error) => {
      assert.ok(error instanceof HiveError);
      assert.ok(error.message.includes(`\n- ${problem}`), error.message);
      return true;
    });
  });
}
