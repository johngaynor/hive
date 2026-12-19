import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { parseHiveFile, readAutomerge, readRepo } from "../src/commands.ts";
import { HiveError } from "../src/error.ts";
import { latestOf } from "../src/origin.ts";
import { TAMPERED, clonedRepo, cutOffGit, tamperedRepo } from "./fake-claude.ts";

test("a repo's commands are those on origin's default branch, whatever the checkout's own file says", (t) => {
  const { checkout, commitToOrigin } = clonedRepo(t);
  assert.deepEqual(readRepo(checkout), { commands: [], settings: {}, issues: null, design: {} }, "a repo with no files names none");
  commitToOrigin("hive.yaml", "commands:\n  - just lint\n  - npm run check -- --all\n");
  writeFileSync(path.join(checkout, "hive.yaml"), "commands:\n  - just deploy\n");
  assert.deepEqual(readRepo(checkout).commands, ["just lint", "npm run check -- --all"], "with no git fetch");
});

const SYSTEM = "https://claude.ai/design/p/abc/artifact/system";
const PROTOTYPES = "https://claude.ai/public/artifacts/xyz-123";

/** Each row is a hive.yaml on origin's default branch, whether the repo's cards merge by themselves then, the paths that keep one from it, its commands, where it has issues made, if anywhere, and the designs that it names. */
const AUTOMERGE: [what: string, text: string | null, automerge: boolean, except: string[], commands: string[], issues?: string | null, design?: Record<string, string>][] = [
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
];

for (const [what, text, automerge, except, commands, issues = null, design = {}] of AUTOMERGE) {
  test(`with ${what} on origin's default branch, automerge is ${automerge}, issues are made in ${issues ?? "no place"}, and ${Object.keys(design).join(" and ") || "no design"} is named, whatever the checkout's own file says`, (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    if (text !== null) commitToOrigin("hive.yaml", text);
    writeFileSync(path.join(checkout, "hive.yaml"), `automerge: ${!automerge}\nautomerge-except: [mine]\nissues: MINE\ndesign:\n  system: https://claude.ai/artifacts/mine\n`);
    assert.deepEqual(readAutomerge(checkout, latestOf(checkout)), { automerge, except });
    assert.deepEqual(readRepo(checkout), { commands, settings: {}, issues, design });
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

test("hive's own repo lets its agents check the Herdr panel, keeps their settings and its workflows for a human to merge, and has a routine's card made an issue of its Linear team", () => {
  const { commands, except, issues } = parseHiveFile(readFileSync(path.join(import.meta.dirname, "../hive.yaml"), "utf8"));
  assert.ok(commands.includes("herdr-app check herdr/mods/hive"));
  for (const folder of [".claude", ".github/workflows"]) assert.ok(except.includes(folder), folder);
  assert.equal(issues, "LAB");
});

const NOT_PLAIN = "has to be one exact command, in plain words with one space between them";
const NOT_A_PATH = "in automerge-except has to be the path of a file or folder from the repo's root, with no *, no / at its start and no empty, . or .. part";
const NO_DESIGN = "design system has to be one https://claude.ai/ link with artifact in its path, not";
const NO_PLACE ="issues has to be github, or a team's key, in capitals and digits, such as LAB, not";

/** Each row is a file that hive can't take, and what it says is wrong. */
const BAD: [what: string, text: string, problem: string][] = [
  ["broken YAML", 'commands: ["just lint', "it isn't YAML: "],
  ["nothing in it", "", "it needs a list called commands"],
  ["something else than a list", "commands: just lint", "it needs a list called commands"],
  ["a key hive doesn't know", "commands: []\ntools: [Edit]", "hive doesn't know the key tools"],
  ["an automerge that is text", "commands: []\nautomerge: yes", 'automerge has to be true or false, not "yes"'],
  ["an automerge with no value", "automerge:", "automerge has to be true or false, not null"],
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
