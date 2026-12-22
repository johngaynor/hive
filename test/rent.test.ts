// Starts hive: none
// Checks rent/setup.sh, which sets up a rented Linux machine, without running
// it whole: CI's Linux is an Ubuntu too, where it would install packages. One
// part of it runs, with a stand-in for every command that it calls.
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

/**
 * Stand-ins for what the part of the script that installs packages calls, on a
 * machine that has all but Node. NodeSource's script always exits with 0, and
 * apt offers Node 26 only once it has run $offered times. Before that, apt
 * offers Ubuntu's own. With no folder on the PATH, nothing real can run.
 */
const STAND_INS = `
set -euo pipefail
PATH=/nonexistent
offered=$1 ran=0 node_major=26 work=/nonexistent
sudo() {
  case "$*" in
    *nodesource.sh) ran=$((ran + 1)); echo "NodeSource's script" ;;
    *"install nodejs") echo "install nodejs" ;;
  esac
}
apt-cache() { if [ "$ran" -ge "$offered" ]; then echo "  Candidate: 26.1.0-1nodesource1"; else echo "  Candidate: 18.19.1+dfsg-6ubuntu5"; fi; }
dpkg-query() { case "$*" in *nodejs) return 1 ;; *) echo "installed 1.0" ;; esac; }
curl() { :; }
sleep() { SECONDS=$((SECONDS + $1)); }
`;

/** Each row is how often NodeSource's script has to run before apt offers Node 26, how often it does run, and whether Node is installed then. */
const NODE: [what: string, offered: number, runs: number, installs: boolean][] = [
  ["installs Node once apt offers version 26", 1, 1, true],
  ["runs NodeSource's script again when it exits with 0 and apt still offers Ubuntu's Node", 3, 3, true],
  ["stops after 5 minutes, and never installs Ubuntu's Node", 1000, 31, false],
];

for (const [what, offered, runs, installs] of NODE) {
  test(`rent/setup.sh ${what}`, () => {
    const [, part] = /^(patiently\(\) \{$.*?)^# Ubuntu's own just/ms.exec(readFileSync(SETUP, "utf8")) ?? [];
    assert.ok(part !== undefined, "the part of the script that installs packages is there");
    const { status, stdout, stderr } = spawnSync("bash", ["-c", `${STAND_INS}${part}`, "setup", String(offered)], { encoding: "utf8" });
    assert.deepEqual(stdout.trim().split("\n"), [...Array(runs).fill("NodeSource's script"), ...(installs ? ["install nodejs"] : [])], stderr);
    assert.equal(status, installs ? 0 : 1, stderr);
  });
}
