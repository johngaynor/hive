import assert from "node:assert/strict";
import { test } from "node:test";
import { nodeFits, oldNode } from "../src/node.ts";

const VERSIONS: [version: string, fits: boolean][] = [
  ["24.1.0", false],
  ["24.2.9", false],
  ["24.0.0", false],
  ["22.18.0", false],
  ["24.3.0", true],
  ["24.12.0", true],
  ["25.0.0", true],
  ["26.15.0", true],
];

test("hive runs on Node 24.3.0 and newer, and on no older one", () => {
  for (const [version, fits] of VERSIONS) assert.equal(nodeFits(version), fits, version);
});

test("the line for an older Node names its version and its path, and why hive needs a newer one", () => {
  assert.equal(
    oldNode("24.1.0", "/Users/someone/.nvm/versions/node/v24.1.0/bin/node"),
    "hive needs Node 24.3 or newer, and this is Node 24.1.0, at /Users/someone/.nvm/versions/node/v24.1.0/bin/node. An older Node prints a warning each time it starts hive, which breaks what reads hive's output.",
  );
});
