// Starts hive: dispatcher, test, worker
// The apt packages that a repo's hive.yaml names, on their way from origin to
// worker.sh. What that does with them is in worker-user.test.ts, so a stand-in
// for the bash that a worker runs it with only notes here what it is given.

import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { HOST, MOST_PACKAGES, PACKAGES, ask, asText } from "../../src/runner/reach.ts";
import { git } from "../../src/git/git.ts";
import { bothIdle, otherComputer, ownTokenOf, portOf, rowsIn, startDispatcher, startTest, startWorker, tokenOf } from "../dispatching.ts";
import { clonedRepo, commands, setEnv, until } from "../fake-claude.ts";
import { ofRoutine, standIn, test } from "./dispatcher-shared.ts";

const CANT = "couldn't install the packages in test-packages: E: Unable to locate package zip";

/** Has the workers that start from now on note in their home folder which packages worker.sh is given for each run. While there is a file `first` in the folder that this gives back, the first run that comes can't start, as when an install fails, and while there is one called `all`, none can. */
function notesPackages(t: TestContext): string {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-installs-")));
  t.after(() => rmSync(folder, { recursive: true }));
  commands(t, {
    bash: `if [ "$5" = run ]; then
  printf '%s\\n' "$2" | sed -n '/^packages=/{p;q;}' >> "$HOME/packages"
  if [ -e '${folder}/all' ] || rm '${folder}/first' 2> /dev/null; then echo "$4: ${CANT}" >&2; exit 255; fi
fi
exec /bin/bash "$@"`,
  });
  return folder;
}

/** The packages that the runs on the computer with that home folder were given, one line for each run. */
const packagesIn = (home: string) => (existsSync(path.join(home, "packages")) ? readFileSync(path.join(home, "packages"), "utf8").trim().split("\n") : []);

/** A checkout whose hive.yaml on origin is `text`. The user's own settings of git are in no file that an agent can write, as on a real computer, since the tests' home folder is in a temporary folder. */
function repoWith(t: TestContext, text: string): string {
  setEnv(t, "GIT_CONFIG_GLOBAL", "/dev/null");
  const { checkout, commitToOrigin } = clonedRepo(t);
  commitToOrigin("justfile");
  commitToOrigin("hive.yaml", text);
  git(checkout, "pull", "--quiet");
  return checkout;
}

test("a worker gets the packages that hive.yaml names on origin's default branch, and not those of the checkout's own, and the run goes to another machine when they can't be installed, or fails when no machine can", async (t) => {
  const installs = notesPackages(t);
  const { home, said } = await startDispatcher(t, "exit 0");
  const checkout = repoWith(t, "test-packages: [g++, zip]\n");
  writeFileSync(path.join(checkout, "hive.yaml"), "test-packages: [mine]\n");
  const alone = startTest(t, checkout);
  assert.equal(await alone.ended, 0, alone.said());
  assert.deepEqual(packagesIn(home), ["packages='g++ zip'"]);

  const mini = otherComputer(t, tokenOf(home));
  mini.put("just", "exit 0");
  startWorker(mini, portOf(home), "mini");
  await until("both machines are idle", bothIdle);
  writeFileSync(path.join(installs, "first"), "");
  const moved = startTest(t, checkout);
  assert.equal(await moved.ended, 0, moved.said());
  assert.deepEqual([packagesIn(home).length + packagesIn(mini.home).length, packagesIn(mini.home)], [3, ["packages='g++ zip'"]], "each machine had it once");
  assert.ok(moved.said().includes(CANT) && moved.said().includes("so the run goes back in the queue."), moved.said());
  assert.ok(said().includes(`: couldn't start a run: ${CANT}\n`), said());

  await until("both machines are idle again", bothIdle);
  writeFileSync(path.join(installs, "all"), "");
  const nowhere = startTest(t, checkout);
  assert.equal(await nowhere.ended, 1);
  assert.ok(nowhere.said().includes("The tests couldn't be run."), nowhere.said());

  // Whatever hands a run in, the dispatcher takes no list that hive.yaml couldn't have had.
  const rows = rowsIn(home);
  for (const packages of ["git-", "zip  unzip", "--purge", "Zip", "z".repeat(MOST_PACKAGES + 1)]) {
    const request = ask({ host: HOST, port: portOf(home), token: ownTokenOf(home) }, "POST", "/runs", { queue: "mine", checkout: "/tmp" });
    request.setHeader(PACKAGES, packages);
    request.end("files");
    const [answer] = (await once(request, "response")) as [IncomingMessage];
    answer.resume();
    assert.equal(answer.statusCode, 400, packages.slice(0, 20));
  }
  assert.deepEqual(rowsIn(home), rows, "none of those was queued");
});

const NONE = "The tests run with no packages installed for them, since";

const OPEN = (checkout: string) => `${NONE} an agent could change where git reads hive.yaml from: git takes settings from ${checkout}/settings/git.cfg.`;
const UNUSABLE = () => `${NONE} hive can't tell which they need: hive.yaml on origin's default branch can't be used:`;

/** Each row is who has hive test run, the repo's hive.yaml on origin, whether git's settings include a file of the checkout's, the packages that hive test hands in, or undefined for none, and what it says of them in that checkout, or null for nothing. For a routine, it says that only in the run's kept output. */
const HANDED_IN: [by: "hand" | "a routine", file: string, isOpen: boolean, packages: string | undefined, says: ((checkout: string) => string) | null][] = [
  ["hand", "test-packages: [zip, g++]\n", false, "zip g++", null],
  ["hand", "test-packages: [zip, g++]\n", true, undefined, OPEN],
  ["hand", "automerge: true\n", true, undefined, null],
  ["hand", "test-packages: []\n", false, undefined, UNUSABLE],
  ["a routine", "test-packages: [zip, g++]\n", true, undefined, OPEN],
  ["a routine", "test-packages: []\n", false, undefined, UNUSABLE],
];

for (const [by, file, isOpen, packages, says] of HANDED_IN) {
  test(`with ${file.trim()} in hive.yaml and git's settings ${isOpen ? "also in a file of the checkout's" : "only in their usual places"}, hive test by ${by} hands in ${packages ?? "no packages"}, and says ${says === null ? "nothing of them" : "why"}`, async (t) => {
    const sent: (string | string[] | undefined)[] = [];
    const answers = (answer: ServerResponse, { method, headers }: IncomingMessage) => {
      if (method === "POST") sent.push(headers[PACKAGES]);
      answer.end();
    };
    await standIn(t, `${asText({ running: true })}${asText({ code: 0 })}`, answers, () => ({ "x-run": "7", [PACKAGES]: "yes" }));
    const checkout = repoWith(t, file);
    if (isOpen) {
      mkdirSync(path.join(checkout, "settings"));
      writeFileSync(path.join(checkout, "settings/git.cfg"), "[a]\n\tb = c\n");
      git(checkout, "config", "include.path", "../settings/git.cfg");
    }
    const isRoutine = by === "a routine";
    const home = process.env.HOME!; // The one that standIn made.
    if (isRoutine) ofRoutine(home, checkout);
    const { said, ended } = startTest(t, checkout);
    assert.equal(await ended, 0, said());
    assert.deepEqual(sent, [packages]);
    const told = isRoutine ? readFileSync(path.join(home, "kept/run-1.txt"), "utf8") : said();
    if (isRoutine) {
      assert.match(said(), /^Run 1 passed, .*\n$/, "it prints only that line");
      assert.doesNotMatch(told, /The tests run (as one|with no area pinned)/);
    }
    assert.deepEqual(told.match(/^The tests run with no packages .*$/gm), says === null ? null : [says(checkout)]);
  });
}
