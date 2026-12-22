// Starts hive: none
// Checks rent/setup.sh, which sets up a rented Linux machine, without running
// it: CI's Linux is an Ubuntu too, where it would install packages.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const SETUP = path.join(import.meta.dirname, "../rent/setup.sh");

test("bash can read rent/setup.sh", () => {
  const { status, stderr } = spawnSync("bash", ["-n", SETUP], { encoding: "utf8" });
  assert.equal(status, 0, stderr);
});

test("rent/setup.sh pins just, with the SHA-256 sum of its download for each architecture", () => {
  const text = readFileSync(SETUP, "utf8");
  assert.match(text, /^just_version=1\.60\.0$/m);
  assert.match(text, /^ *x86_64\) just_sum=c8f0c3c43a4ad4061857a491dce23427f2828f24cff2ebb6dd8d8024ba79a131 ;;$/m);
  assert.match(text, /^ *aarch64\) just_sum=0f87f3faa0b6de4316e75e599543d9011476299702015191ad085870466125ca ;;$/m);
});
