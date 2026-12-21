// Starts hive: none
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { importersIn } from "../src/tests/changed.ts";

/** A file at the root of src/, which holds hive's shared utilities. */
const ROOT = /^src\/[^/]+\.ts$/;

/** A file in a folder of src/, which builds on the root. */
const IN_FOLDER = /^src\/[^/]+\/.+/;

test("no file at the root of src/ but src/cli.ts imports from a folder of src/", () => {
  const { importers } = importersIn(path.join(import.meta.dirname, ".."));
  const upward: string[] = [];
  for (const [imported, by] of importers) {
    if (!IN_FOLDER.test(imported)) continue;
    for (const file of by) {
      if (ROOT.test(file) && file !== "src/cli.ts") upward.push(`${file} imports ${imported}`);
    }
  }
  assert.deepEqual(upward.sort(), [], `The root of src/ imports only from itself, but:\n${upward.join("\n")}`);
});
