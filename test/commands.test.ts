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
  assert.deepEqual(readRepo(checkout), { commands: [], settings: {} }, "a repo with no files names none");
  commitToOrigin("hive.yaml", "commands:\n  - just lint\n  - npm run check -- --all\n");
  writeFileSync(path.join(checkout, "hive.yaml"), "commands:\n  - just deploy\n");
  assert.deepEqual(readRepo(checkout).commands, ["just lint", "npm run check -- --all"], "with no git fetch");
});

/** Each row is a hive.yaml on origin's default branch, and whether the repo's cards merge by themselves then. */
const AUTOMERGE: [what: string, text: string | null, automerge: boolean, commands: string[]][] = [
  ["no hive.yaml", null, false, []],
  ["no automerge", "commands: [just lint]", false, ["just lint"]],
  ["automerge: false", "commands: [just lint]\nautomerge: false", false, ["just lint"]],
  ["automerge: true", "commands: [just lint]\nautomerge: true", true, ["just lint"]],
  ["automerge: true and no commands", "automerge: true", true, []],
];

for (const [what, text, automerge, commands] of AUTOMERGE) {
  test(`with ${what} on origin's default branch, automerge is ${automerge}, whatever the checkout's own file says`, (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    if (text !== null) commitToOrigin("hive.yaml", text);
    writeFileSync(path.join(checkout, "hive.yaml"), `automerge: ${!automerge}\n`);
    assert.equal(readAutomerge(checkout, latestOf(checkout)), automerge);
    assert.deepEqual(readRepo(checkout).commands, commands);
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

test("hive's own repo lets its agents check the Herdr panel", () => {
  const text = readFileSync(path.join(import.meta.dirname, "../hive.yaml"), "utf8");
  assert.ok(parseHiveFile(text).commands.includes("herdr-app check herdr/mods/hive"));
});

const NOT_PLAIN = "has to be one exact command, in plain words with one space between them";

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
