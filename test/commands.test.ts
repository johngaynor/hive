import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { parseCommands, readCommands } from "../src/commands.ts";
import { HiveError } from "../src/error.ts";
import { git } from "../src/store.ts";
import { clonedRepo } from "./fake-claude.ts";

test("a repo's commands are those on origin's default branch, whatever the checkout's own file says", (t) => {
  const { checkout, commitToOrigin } = clonedRepo(t);
  assert.deepEqual(readCommands(checkout), [], "a repo with no file names none");
  commitToOrigin("hive.yaml", "commands:\n  - just lint\n  - npm run check -- --all\n");
  git(checkout, "fetch", "--quiet", "origin");
  writeFileSync(path.join(checkout, "hive.yaml"), "commands:\n  - just deploy\n");
  assert.deepEqual(readCommands(checkout), ["just lint", "npm run check -- --all"]);
});

test("hive's own repo lets its agents check the Herdr panel", () => {
  const text = readFileSync(path.join(import.meta.dirname, "../hive.yaml"), "utf8");
  assert.ok(parseCommands(text).includes("herdr-app check herdr/mods/hive"));
});

const NOT_PLAIN = "has to be one exact command, in plain words with one space between them";

/** Each row is a file that hive can't take, and what it says is wrong. */
const BAD: [what: string, text: string, problem: string][] = [
  ["broken YAML", 'commands: ["just lint', "it isn't YAML: "],
  ["nothing in it", "", "it needs a list called commands"],
  ["something else than a list", "commands: just lint", "it needs a list called commands"],
  ["a key hive doesn't know", "commands: []\ntools: [Edit]", "hive doesn't know the key tools"],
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
    assert.throws(() => parseCommands(text), (error) => {
      assert.ok(error instanceof HiveError);
      assert.ok(error.message.includes(`\n- ${problem}`), error.message);
      return true;
    });
  });
}
