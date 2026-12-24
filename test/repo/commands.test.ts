// Starts hive: none
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { heldBackOf, parseHiveFile, readAutomerge, readRepo } from "../../src/repo/commands.ts";
import { HiveError } from "../../src/error.ts";
import { latestOf } from "../../src/git/origin.ts";
import type { Services } from "../../src/services/services.ts";
import { TAMPERED, clonedRepo, cutOffGit, tamperedRepo } from "../fake-claude.ts";

test("a repo's commands are those on origin's default branch, whatever the checkout's own file says", (t) => {
  const { checkout, commitToOrigin } = clonedRepo(t);
  assert.deepEqual(readRepo(checkout), { commands: [], settings: {}, issues: null, design: {}, services: {}, shards: null, testOn: {} }, "a repo with no files names none");
  commitToOrigin("hive.yaml", "commands:\n  - just lint\n  - npm run check -- --all\n");
  writeFileSync(path.join(checkout, "hive.yaml"), "commands:\n  - just deploy\n");
  assert.deepEqual(readRepo(checkout).commands, ["just lint", "npm run check -- --all"], "with no git fetch");
});

const SYSTEM = "https://claude.ai/design/p/abc/artifact/system";
const PROTOTYPES = "https://claude.ai/public/artifacts/xyz-123";

const ALL_SERVICES = [
  "services:",
  "  db: {recipe: postgres, version: '16.4', env: {POSTGRES_PASSWORD: secret, PGPORT: 5432}}",
  "  cache: {recipe: redis}",
  "  web: {recipe: command, command: npm run dev, port: 3000, health: /health, env: {DEBUG: true}, setup: npm ci, depends_on: [db, cache]}",
].join("\n");

/** Each row is a hive.yaml on origin's default branch, whether the repo's cards merge by themselves then, the paths that keep one from it, its commands, where it has issues made, if anywhere, the designs that it names, its services, into how many shards a run of its tests is split at most, which is Infinity with no most and null when none is split, and the machine of each test area that it pins to one. */
const AUTOMERGE: [what: string, text: string | null, automerge: boolean, except: string[], commands: string[], issues?: string | null, design?: Record<string, string>, services?: Services, shards?: number | null, testOn?: Record<string, string>][] = [
  ["no hive.yaml", null, false, [], []],
  ["no automerge", "commands: [just lint]", false, [], ["just lint"]],
  ["automerge: false", "commands: [just lint]\nautomerge: false", false, [], ["just lint"]],
  ["automerge: true", "commands: [just lint]\nautomerge: true", true, [], ["just lint"]],
  ["automerge: true and no commands", "automerge: true", true, [], []],
  ["automerge: true and paths that it leaves out", "automerge: true\nautomerge-except: [docs/, a.txt]", true, ["docs", "a.txt"], []],
  ["only paths that automerge leaves out", "automerge-except: [docs]", false, ["docs"], []],
  ["only a team for issues", "issues: LAB", false, [], [], "LAB"],
  ["a team for issues beside the other keys", "commands: [just lint]\nautomerge: true\nissues: WEB2", true, [], ["just lint"], "WEB2"],
  ["only GitHub for issues", "issues: github", false, [], [], "github"],
  ["only a prototypes doc", `design:\n  prototypes: ${PROTOTYPES}`, false, [], [], null, { prototypes: PROTOTYPES }],
  ["both designs beside commands", `commands: [just lint]\ndesign:\n  system: ${SYSTEM}\n  prototypes: ${PROTOTYPES}`, false, [], ["just lint"], null, { system: SYSTEM, prototypes: PROTOTYPES }],
  ["only a database for services", "services:\n  db: {recipe: postgres}", false, [], [], null, {}, { db: { recipe: "postgres", env: {} } }],
  [
    "services of every recipe beside commands",
    `commands: [just lint]\n${ALL_SERVICES}`,
    false,
    [],
    ["just lint"],
    null,
    {},
    {
      db: { recipe: "postgres", version: "16.4", env: { POSTGRES_PASSWORD: "secret", PGPORT: "5432" } },
      cache: { recipe: "redis", env: {} },
      web: { recipe: "command", command: "npm run dev", port: 3000, health: "/health", env: { DEBUG: "true" }, setup: "npm ci", depends_on: ["db", "cache"] },
    },
  ],
  ["only test-shards", "test-shards: 4", false, [], [], null, {}, {}, 4],
  ["test-shards beside commands", "commands: [just lint]\ntest-shards: 2", false, [], ["just lint"], null, {}, {}, 2],
  ["only test-shards: true", "test-shards: true", false, [], [], null, {}, {}, Infinity],
  ["only test-shards: false", "test-shards: false", false, [], [], null, {}, {}, null],
  ["only test-on","test-on: {herdr/mod-check: this Mac}", false, [], [], null, {}, {}, null, { "herdr/mod-check": "this Mac" }],
  ["test-on beside commands", "commands: [just lint]\ntest-on:\n  tests: you@mini-1\n  herdr: mini-2.local", false, [], ["just lint"], null, {}, {}, null, { tests: "you@mini-1", herdr: "mini-2.local" }],
];

for (const [what, text, automerge, except, commands, issues = null, design = {}, services = {}, shards = null, testOn = {}] of AUTOMERGE) {
  test(`with ${what} on origin's default branch, automerge is ${automerge}, issues are made in ${issues ?? "no place"}, and ${Object.keys(design).join(" and ") || "no design"} is named, with ${Object.keys(services).join(" and ") || "no service"}, the tests run in ${shards === Infinity ? "any number of" : (shards ?? "no")} shards, and ${Object.keys(testOn).join(" and ") || "no test area"} is pinned, whatever the checkout's own file says`, (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    if (text !== null) commitToOrigin("hive.yaml", text);
    writeFileSync(path.join(checkout, "hive.yaml"), `automerge: ${!automerge}\nautomerge-except: [mine]\nissues: MINE\ndesign:\n  system: https://claude.ai/artifacts/mine\nservices:\n  mine: {recipe: redis}\ntest-shards: 9\ntest-on: {mine: mine}\n`);
    assert.deepEqual(readAutomerge(checkout, latestOf(checkout)), { automerge, except });
    assert.deepEqual(readRepo(checkout), { commands, settings: {}, issues, design, services, shards, testOn });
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

const NOT_PLAIN = "has to be one exact command, in plain words with one space between them";
const NOT_A_PATH = "in automerge-except has to be the path of a file or folder from the repo's root, with no *, no / at its start and no empty, . or .. part";
const NO_DESIGN = "design system has to be one https://claude.ai/ link with artifact in its path, not";
const NO_PORT = "port has to be a whole number from 1 to 65535, not";
const HOST_PORT = "sets a port on the host, which a repo never can. Write only the port in its container, such as port: 3000, and Docker picks the host's";
/** A command service with all that it needs, but for the closing brace, so that a row can add a key. */
const WEB = "web: {recipe: command, command: npm start, port: 3000, health: /";
const NO_SHARDS = "test-shards has to be true, false or a whole number of 2 or more, not";
const NO_MAP = "test-on has to be a map from a test area to a machine's name, such as herdr/mod-check: this Mac, not";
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
  ["services that are a list", "services: [db]", 'services has to name each service on a line of its own, with its recipe, not ["db"]'],
  ["services with no value", "services:", "services has to name each service on a line of its own, with its recipe, not null"],
  ["a service that is text", "services:\n  db: postgres", 'services db: it has to name its recipe, postgres, redis, command, and what it needs, each on a line of its own, not "postgres"'],
  ["a service with no recipe", "services:\n  db: {version: 16}", "services db: it needs a recipe: postgres, redis, command"],
  ["a recipe hive doesn't know", "services:\n  db: {recipe: mysql}", "services db: hive doesn't know the recipe mysql, only postgres, redis and command"],
  ["a key a data recipe doesn't know", "services:\n  db: {recipe: postgres, image: postgres:16}", "services db: hive doesn't know the key image for the recipe postgres, only recipe, version and env"],
  ["a port on a data recipe", "services:\n  cache: {recipe: redis, port: 6380}", "services cache: hive doesn't know the key port for the recipe redis, only recipe, version and env"],
  ["a key the command recipe doesn't know", `services:\n  ${WEB}, image: node}`, "services web: hive doesn't know the key image for the recipe command, only recipe, command, port, health, env, setup and depends_on"],
  ["a version with a decimal point that YAML reads as a number", "services:\n  db: {recipe: postgres, version: 16.1}", 'services db: version has to be an image tag in quotes, such as "16.4", or a whole number, not 16.1'],
  ["an env that is a list", "services:\n  db: {recipe: postgres, env: [A=1]}", 'services db: env has to name each variable on a line of its own, with its value, not ["A=1"]'],
  ["an env value that is a list", "services:\n  db: {recipe: postgres, env: {A: [1]}}", "services db: env A has to be text, a number, or true or false, not [1]"],
  ["a command service with no command", "services:\n  web: {recipe: command, port: 3000, health: /}", "services web: it needs a command, which runs it"],
  ["a command service with no port", "services:\n  web: {recipe: command, command: npm start, health: /}", "services web: it needs a port, which it listens on"],
  ["a command service with no health", "services:\n  web: {recipe: command, command: npm start, port: 3000}", "services web: it needs a health path, which answers once it is up, such as /health"],
  ["a port that isn't a number", "services:\n  web: {recipe: command, command: npm start, port: http, health: /}", `services web: ${NO_PORT} "http"`],
  ["a port that is a number in quotes", "services:\n  web: {recipe: command, command: npm start, port: '3000', health: /}", `services web: ${NO_PORT} "3000"`],
  ["a port out of range", "services:\n  web: {recipe: command, command: npm start, port: 70000, health: /}", `services web: ${NO_PORT} 70000`],
  ["a host port", "services:\n  web: {recipe: command, command: npm start, port: '3000:3000', health: /}", `services web: port "3000:3000" ${HOST_PORT}`],
  ["a host port with an address", "services:\n  web: {recipe: command, command: npm start, port: '127.0.0.1:3000:3000', health: /}", `services web: port "127.0.0.1:3000:3000" ${HOST_PORT}`],
  ["a health that isn't a path", "services:\n  web: {recipe: command, command: npm start, port: 3000, health: health}", 'services web: health has to be a URL path that starts with /, such as /health, not "health"'],
  ["a depends_on that is text", `services:\n  db: {recipe: postgres}\n  ${WEB}, depends_on: db}`, 'services web: depends_on has to be a list of the services that it waits for, not "db"'],
  ["a depends_on that names no service", `services:\n  ${WEB}, depends_on: [db]}`, "services web: depends_on names db, which isn't a service in services"],
  ["a service that depends on itself", `services:\n  ${WEB}, depends_on: [web]}`, "services: depends_on makes a cycle: web → web"],
  [
    "services that depend on each other",
    "services:\n  web: {recipe: command, command: npm start, port: 3000, health: /, depends_on: [api]}\n  api: {recipe: command, command: npm run api, port: 4000, health: /, depends_on: [web]}",
    "services: depends_on makes a cycle: web → api → web",
  ],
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
