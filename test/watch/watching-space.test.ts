// Starts hive: watching
import assert from "node:assert/strict";
import { symlinkSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { lockWatch } from "../../src/watch/file.ts";
import { clonedRepo, inSpace } from "../fake-claude.ts";
import { hive } from "../fake-cli.ts";
import "../leftovers.ts";

/** What each repo's paragraph starts with, with the repo's folder for `<repo>`. */
const RUNS = "A hive watch runs for <repo>, and starts each issue in Todo of the Linear team LAB";
const NONE = "No hive watch runs for <repo>, ";
const UNUSABLE = "hive.yaml on origin's default branch can't be used:\n";

/** Each row is a space of two repos: what its first repo by name, api, and its second have, as whether a watch runs for it and what its hive.yaml says, whether the second has another link, how each one's paragraph starts, and the exit code. */
const SPACES: [what: string, api: [runs: boolean, yaml: string], own: [runs: boolean, yaml: string], twice: boolean, says: [string, string], code: number][] = [
  ["a watch runs for both", [true, "issues: LAB\n"], [true, "issues: LAB\n"], false, [RUNS, RUNS], 0],
  ["a watch runs for only one", [false, "issues: LAB\n"], [true, "issues: LAB\n"], false, [NONE, RUNS], 0],
  ["a watch runs for both and one is linked twice", [true, "issues: LAB\n"], [true, "issues: LAB\n"], true, [RUNS, RUNS], 0],
  ["the hive.yaml of the first can't be used", [true, "issues: [\n"], [true, "issues: LAB\n"], false, [UNUSABLE, RUNS], 1],
];
for (const [what, api, own, twice, says, code] of SPACES) {
  test(`hive watching in the folder of a space with two repos says of each, by name, what it says in its main folder, when ${what}`, (t) => {
    const [first, second] = [api, own].map(([runs, yaml]) => {
      const { checkout, commitToOrigin } = clonedRepo(t, { space: false });
      commitToOrigin("hive.yaml", yaml);
      if (runs) t.after(lockWatch(checkout)!);
      return checkout;
    }) as [string, string];
    const space = inSpace(t, second); // Its link is called hive-…, so api comes before it, though it is linked after it.
    symlinkSync(first, path.join(space, "repos/api"));
    if (twice) symlinkSync(second, path.join(space, "repos/web"));

    const paragraphs = [first, second].map((checkout, i) => {
      const { stdout, stderr } = hive(checkout, "watching");
      const said = stdout + stderr; // The reason why it fails there is on stderr.
      assert.ok(said.startsWith(says[i]!.replace("<repo>", checkout)), said);
      return said;
    });
    const { status, stdout, stderr } = hive(space, "watching");
    assert.equal(stderr, "");
    assert.equal(stdout, paragraphs.join("\n"));
    assert.equal(status, code);
  });
}
