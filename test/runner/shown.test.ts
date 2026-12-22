// Starts hive: none
// Which machines have shown that they can run tests, as
// ~/.hive/dispatcher/shown keeps it, and what counts of what a worker says that
// it runs them with.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { OWN, dispatcherFile } from "../../src/runner/reach.ts";
import { hasShown, noteShown, readShown, shownIn, toolsIn } from "../../src/runner/shown.ts";
import { setEnv } from "../fake-claude.ts";

const TOOLS = "Darwin 25.2.0, v24.3.0, just 1.43.0, git version 2.50.1";

test("a machine has shown that it can run tests when the file has its name with the tools that it has now", () => {
  const shown = shownIn(`mini\t${TOOLS}\n${OWN}\t${TOOLS}\n\nno-tab ${TOOLS}\n\tno name\nno-tools\t\nthree\ta\tb\n`);
  /** Each row is a machine as the dispatcher has it, what it runs the tests with now, and whether it has shown it. */
  const ROWS: [what: string, worker: string, tools: string, has: boolean][] = [
    ["the same line", "mini", TOOLS, true],
    ["this Mac", OWN, TOOLS, true],
    ["a changed line", "mini", TOOLS.replace("just 1.43.0", "just 0.1"), false],
    ["a name that isn't there", "studio", TOOLS, false],
    ["another user on the same computer", "you@mini", TOOLS, false],
    ["a line with no tab", "no-tab", TOOLS, false],
    ["a line with no tools, for a machine that says none", "no-tools", "", false],
    ["a line with two tabs", "three", "a", false],
  ];
  for (const [what, worker, tools, has] of ROWS) assert.equal(hasShown(shown, worker, tools), has, what);
  assert.deepEqual([...shown.keys()], ["mini", OWN]);
});

test("what a worker says that it runs the tests with is kept as one plain line of limited length", () => {
  /** Each row is what it says, and what counts of that. */
  const ROWS: [what: string, says: string, counts: string][] = [
    ["a usual line", `${TOOLS}\n`, TOOLS],
    ["tabs and line breaks", "a\tb\r\nmini-2\tc\n", "a b mini-2 c"],
    ["control characters", "a\x1b[2Jb\x00", "a␛[2Jb␀"],
    ["too much text", "x".repeat(5000), "x".repeat(300)],
    ["a character of two units at the end", "🐝".repeat(400), "🐝".repeat(300)],
    ["nothing", " \n", ""],
  ];
  for (const [what, says, counts] of ROWS) assert.equal(toolsIn(says), counts, what);
});

test("the file keeps each machine once, with the last tools that it showed it with, and one that said none isn't there", (t) => {
  const home = mkdtempSync(path.join(tmpdir(), "hive-home-"));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  const said: string[] = [];
  const says = (text: string) => void said.push(text);
  const shown = readShown(says);
  assert.equal(shown.size, 0, "there is no file yet");
  noteShown(shown, "mini", "old", says);
  noteShown(shown, OWN, TOOLS, says);
  noteShown(shown, "studio", "", says);
  noteShown(shown, "mini", TOOLS, says);
  assert.equal(readFileSync(dispatcherFile("shown"), "utf8"), `mini\t${TOOLS}\n${OWN}\t${TOOLS}\n`);
  assert.deepEqual(readShown(says), shown);
  assert.equal(said.join("\n"), "");

  rmSync(dispatcherFile("shown"));
  mkdirSync(dispatcherFile("shown")); // So that it can be neither read nor written.
  writeFileSync(path.join(dispatcherFile("shown"), "a file"), "");
  assert.equal(readShown(says).size, 0);
  noteShown(shown, "studio", TOOLS, says);
  assert.deepEqual(said.map((text) => text.split(": ")[0]), [`Which machines have shown that they can run tests can't be read from ${dispatcherFile("shown")}`, `That studio has shown that it can run tests can't be kept in ${dispatcherFile("shown")}`]);
  assert.ok(hasShown(shown, "studio", TOOLS), "it counts though the file can't be written");
});
