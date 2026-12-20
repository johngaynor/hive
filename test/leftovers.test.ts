// Starts hive: test
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import "./leftovers.ts";

test("tests that fail partway leave nothing running, so their run ends and shows why they failed", async (t) => {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(folder, { recursive: true }));
  const noted = path.join(folder, "pids");
  writeFileSync(noted, "");
  const { NODE_TEST_CONTEXT: _, ...env } = process.env; // With it, node takes this for a test file of the run that it is in.
  const run = spawn(process.execPath, ["--test", path.join(import.meta.dirname, "partway.ts")], { env: { ...env, PARTWAY: noted }, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  for (const output of [run.stdout, run.stderr]) output.on("data", (chunk: Buffer) => (said += chunk));
  const [ended] = await once(run, "close", { signal: AbortSignal.timeout(30_000) }).catch(() => ["not in 30 seconds"]);

  const pids = readFileSync(noted, "utf8").split(/\s+/).filter((pid) => pid !== "").map(Number);
  const left = pids.filter((pid) => {
    try {
      return process.kill(pid, "SIGKILL"); // It throws when there is none. One that is left has no parent here to know it by.
    } catch {
      return false;
    }
  });
  assert.deepEqual({ ended, started: pids.length, left }, { ended: 1, started: 6, left: [] }, said);
  for (const why of ["failed partway while hive runs", "test timed out after 5000ms", "failed partway once hive was killed"]) assert.ok(said.includes(why), said);
});
