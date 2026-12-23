// Starts hive: none
// machine-runs.ts, which gives the tile Fleet of hive-v3 the last runs of the tests
// on one machine, run as the tile runs it. What the tile draws is in fleet-tile.test.ts.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { promisify } from "node:util";
import { setEnv } from "../fake-claude.ts";

const SCRIPT = path.join(import.meta.dirname, "../../herdr/mods/hive/machine-runs.ts");
const NOW = Date.now();

/** What machine-runs.ts prints of `machine`, in a home folder of the test's own, in which `fill` is given the path of compute.jsonl, and where the user called this computer `own`, or nothing with null. */
async function printed(t: TestContext, machine: string, fill: (file: string) => void, own: string | null = null) {
  const home = mkdtempSync(path.join(tmpdir(), "hive-home-"));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  mkdirSync(path.join(home, ".hive"));
  if (own !== null) writeFileSync(path.join(home, ".hive/name"), `${own}\n`);
  fill(path.join(home, ".hive/compute.jsonl"));
  const { stdout } = await promisify(execFile)(process.execPath, [SCRIPT, machine], { timeout: 60_000, killSignal: "SIGKILL" });
  return JSON.parse(stdout);
}

/** A run that ended that many minutes ago and took as many seconds, by which the tests know it. */
const used = (minutesAgo: number, more: object = {}) => ({ time: new Date(NOW - minutesAgo * 60_000).toISOString(), repo: "api", seconds: minutesAgo, cpu: 60, passed: true, tests: 12, ...more });
const textOf = (lines: object[]) => lines.map((line) => `${JSON.stringify(line)}\n`).join("");
const secondsOf = ({ runs }: { runs: { seconds: number }[] }) => runs.map(({ seconds }) => seconds);

/** One run on this Mac, two under a name that it may have, two on mini-1, one on a machine whose name starts with that, and one of a worker that was started on this Mac with hive worker, which has its hostname. */
const LINES = [used(1), used(2, { on: "given-name" }), used(3, { on: "you@Given-Name.local" }), used(4, { on: "mini-1" }), used(5, { on: "you@Mini-1.local" }), used(6, { on: "mini-10" }), used(7, { on: hostname() })];
/** Each row is the machine that is asked for, the name that the user gave this Mac, or null, and the runs that are printed. */
const MACHINES: [machine: string, own: string | null, runs: number[]][] = [
  ["this Mac", null, [1, 7]],
  ["given-name", "given-name", [1, 2, 3, 7]],
  ["this Mac", "given-name", [1, 2, 3, 7]],
  ["mini-1", "given-name", [4, 5]],
  ["me@MINI-1.local", null, [4, 5]],
  ["mini-2", null, []],
];
for (const [machine, own, runs] of MACHINES) {
  test(`machine-runs.ts prints the runs of ${machine} alone, with this Mac called ${own ?? "nothing"}`, async (t) => {
    assert.deepEqual(secondsOf(await printed(t, machine, (file) => writeFileSync(file, textOf(LINES)), own)), runs);
  });
}

test("machine-runs.ts prints the last 20 runs, the newest first, wherever their lines are", async (t) => {
  const minutes = [...Array.from({ length: 12 }, (_, i) => 2 * i + 2), ...Array.from({ length: 12 }, (_, i) => 2 * i + 1)]; // 2 to 24, then 1 to 23.
  assert.deepEqual(secondsOf(await printed(t, "this Mac", (file) => writeFileSync(file, textOf(minutes.map((ago) => used(ago)))))), Array.from({ length: 20 }, (_, i) => i + 1));
});

test("machine-runs.ts leaves out each damaged line, has a run from before hive kept more with only what it has, and shows a control character as a sign", async (t) => {
  const card = { id: "LAB-1", title: "A \u001b[2Jtitle" };
  const old = { time: used(3).time, repo: "web", seconds: 3, cpu: 60 };
  const said = await printed(t, "this Mac", (file) => writeFileSync(file, `null\n{}\n${textOf([old, used(1, { passed: "yes" }), used(1, { card: "LAB-1" }), used(2, { card, passed: false })])}{"time":"20`));
  assert.deepEqual(said, { runs: [{ card: { id: "LAB-1", title: "A ␛[2Jtitle" }, repo: "api", passed: false, tests: 12, seconds: 2 }, { repo: "web", seconds: 3 }] });
});

test("machine-runs.ts prints no run when none was ever counted", async (t) => {
  assert.deepEqual(await printed(t, "this Mac", () => {}), { runs: [] });
});

test("machine-runs.ts prints why the runs can't be read", async (t) => {
  const said = await printed(t, "this Mac", (file) => mkdirSync(file)); // Which no one can read as a file.
  assert.deepEqual(Object.keys(said), ["problem"]);
  assert.match(said.problem, /^EISDIR/);
});
