// Starts hive: factories
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { hive } from "./fake-cli.ts";

/** Whether `file` is somewhere below `folder`. */
const isIn = (file: string, folder: string) => file.startsWith(`${folder}${path.sep}`);

test("a hive that a test starts keeps node's compile cache in a temporary folder outside the test's home folder", () => {
  const cache = process.env.NODE_COMPILE_CACHE;
  assert.ok(cache, "NODE_COMPILE_CACHE names a folder");
  assert.ok(isIn(cache, realpathSync(tmpdir())), cache);
  assert.ok(!isIn(cache, homedir()), cache);
  const { status, stderr } = hive(tmpdir(), "factories", "--json");
  assert.equal(status, 0, stderr);
  assert.notDeepEqual(readdirSync(cache), []);
});

test("the folder of the compile cache is gone once the process of its test file has ended", () => {
  const { NODE_TEST_CONTEXT: _, ...env } = process.env; // With it, node takes this for a test file of the run that it is in.
  const helper = pathToFileURL(path.join(import.meta.dirname, "fake-claude.ts")).href;
  const script = `import { existsSync } from "node:fs";
    await import(${JSON.stringify(helper)});
    const folder = process.env.NODE_COMPILE_CACHE;
    console.log("cache: " + JSON.stringify({ folder, there: existsSync(folder ?? "") }));`;
  const { status, stdout, stderr } = spawnSync(process.execPath, ["--input-type=module", "--eval", script], { env, encoding: "utf8" });
  assert.equal(status, 0, stderr);
  const said = /^cache: (.*)$/m.exec(stdout)?.[1]; // Node's test runner, which the helper imports, may print too.
  assert.ok(said, stdout);
  const { folder, there } = JSON.parse(said) as { folder?: string; there: boolean };
  assert.ok(folder && there, `the folder is there while the process runs: ${said}`);
  assert.notEqual(folder, process.env.NODE_COMPILE_CACHE);
  assert.ok(!existsSync(folder), `${folder} is gone`);
});
