// Starts hive: none
// What worker.sh makes of a run's folder on the machine of the run. The other
// tests of the workers are in the other worker-*.test.ts files.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { runScript } from "../../src/runner/worker.ts";
import { ownHome, repoWithFile, test } from "../dispatching.ts";
import { modeOf } from "../fake-claude.ts";
import { KEPT } from "./worker-shared.ts";

/** Has worker.sh, or the text `script` in its place, run all the tests of the checkout in the archive `files`, as the machine mini, and gives back how it ended and what it said. */
async function scriptWith(files: Buffer, text = runScript()): Promise<{ code: number | null; said: string }> {
  const script = spawn("bash", ["-c", text, "hive", "mini"], { stdio: ["pipe", "pipe", "pipe"] });
  let said = "";
  for (const output of [script.stdout, script.stderr]) output.on("data", (chunk: Buffer) => (said += chunk));
  script.stdin.on("error", () => {}); // It may end without reading it all.
  script.stdin.write(`${files.length}\n`);
  script.stdin.write(files); // It stays open, since the script stops the tests when it ends.
  const [code] = await once(script, "close");
  return { code, said };
}

test("a worker from before an update, which gives worker.sh only the machine's name, has it run all the tests", async (t) => {
  ownHome(t, 'echo "just was given: $*"; exit 3');
  const { code, said } = await scriptWith(execFileSync("tar", ["-czf", "-", "-C", repoWithFile(t).checkout, "justfile"]));
  assert.equal(code, 3, said);
  assert.match(said, /just was given: test$/m); // A count can come right before it.
});

/** Each row is which of hive's folders there are in the home folder before a run, which all can open. */
const OPEN: [what: string, before: string[]][] = [
  ["is there yet but ~/.hive", []], // Which ownHome makes, for the file that lets the tests run on Linux.
  ["was closed to others", ["hive-tests", ".hive"]],
];

for (const [what, before] of OPEN) {
  test(`only the user can open hive's folders on the machine of a run when none ${what}, and the tests have the umask and the files that they would have`, async (t) => {
    const home = ownHome(t, 'umask > "$HOME/umask"; ls -ld plain script | cut -c 1-10 > "$HOME/files"; ls -ldn "$HOME/hive-tests" | cut -c 1-10 > "$HOME/folder"');
    for (const name of before) {
      mkdirSync(path.join(home, name), { recursive: true });
      chmodSync(path.join(home, name), 0o755);
    }
    const { checkout } = repoWithFile(t);
    for (const [name, mode] of [["plain", 0o644], ["script", 0o755]] as const) {
      writeFileSync(path.join(checkout, name), "");
      chmodSync(path.join(checkout, name), mode);
    }
    const { code, said } = await scriptWith(execFileSync("tar", ["-czf", "-", "-C", checkout, "justfile", "plain", "script"]));
    assert.equal(code, 0, said);
    const saw = (name: string) => readFileSync(path.join(home, name), "utf8").trim();
    assert.equal(saw("folder"), "drwx------");
    for (const name of new Set(["hive-tests", ".hive", ".hive/test-runs", ...before])) assert.equal(modeOf(path.join(home, name)), 0o700, name);
    assert.equal(parseInt(saw("umask"), 8), process.umask());
    assert.deepEqual(saw("files").split("\n"), ["-rw-r--r--", "-rwxr-xr-x"]);
  });
}

/** The names of the files that worker.sh kept in the run's folder before it kept them elsewhere, which the tests could make links. */
const BOOKKEEPING = ["times", "ours", "ours.new", "overdue", "shell", "holder", "said"];

/** Of those, the ones whose link leads to a file that is there, which the test then finds as it was. The rest lead to none, which it then finds still missing. */
const LED_TO = ["times", "ours", "overdue", "holder"];

test("the run's folder, which the tests can write, has only their checkout and their report, and links that they put there in place of the worker's own files aren't written through", async (t) => {
  const plant = BOOKKEEPING.map((name) => `ln -sf "$HOME/target-${name}" "../${name}"`).join("; ");
  const home = ownHome(t, `LC_ALL=C ls .. > "$HOME/listed"; ${plant}; sleep 2.5`); // keep_counting looks every second.
  for (const name of LED_TO) writeFileSync(path.join(home, `target-${name}`), KEPT);
  const { code, said } = await scriptWith(execFileSync("tar", ["-czf", "-", "-C", repoWithFile(t).checkout, "justfile"]));
  assert.equal(code, 0, said);
  assert.equal(readFileSync(path.join(home, "listed"), "utf8"), "repo\nreport\n");
  for (const name of BOOKKEEPING) {
    const target = path.join(home, `target-${name}`);
    if (LED_TO.includes(name)) assert.equal(readFileSync(target, "utf8"), KEPT, name);
    else assert.equal(existsSync(target), false, name);
  }
});

test("a run's folder that is there before the run makes it, as when tests made it with a link in it, isn't used, and the run fails as one that couldn't start", async (t) => {
  const home = ownHome(t, 'touch "$HOME/ran"');
  const elsewhere = path.join(home, "elsewhere");
  mkdirSync(elsewhere);
  mkdirSync(path.join(home, "hive-tests/1000000000-1"), { recursive: true });
  symlinkSync(elsewhere, path.join(home, "hive-tests/1000000000-1/repo"));
  const named = runScript().replace("$(date +%s)-$$", "1000000000-1");
  assert.notEqual(named, runScript(), "the script names its run so");
  const { code, said } = await scriptWith(execFileSync("tar", ["-czf", "-", "-C", repoWithFile(t).checkout, "justfile"]), named);
  assert.equal(code, 255, said);
  assert.match(said, /^mini: couldn't make a folder in /m);
  assert.deepEqual(readdirSync(elsewhere), []);
  assert.equal(existsSync(path.join(home, "ran")), false);
});
