// Starts hive: dispatcher, worker, test
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { lineNow } from "../../herdr/mods/hive/tests.ts";
import { codeIn } from "../../src/git/code.ts";
import { HOST } from "../../src/runner/reach.ts";
import { git } from "../../src/git/git.ts";
import { work } from "../../src/runner/worker.ts";
import { KEY_NAMES, LIMIT, NAMED, dispatchHere, hasBegun, isGoing, letEnd, network, otherComputer, ownHome, portOf, startDispatcher, startNamed, startWorker, tokenOf } from "../dispatching.ts";
import { clonedHive, commands, until as untilIn } from "../fake-claude.ts";
import "../leftovers.ts";

/** Each test here starts many processes, which takes long on a busy machine. */
const until = (what: string, isSo: () => boolean | Promise<boolean>, seconds = 30) => untilIn(what, isSo, seconds);

/** A test that fails when it isn't done in time, as in dispatcher.test.ts. */
const test = (name: string, work: (t: TestContext) => Promise<void>) => anyTest(name, { timeout: LIMIT }, work);

const NO_MATCH = "its hive doesn't match the dispatcher's. Update hive on both computers, then start both again.";
const REFUSED = "The dispatcher refuses this machine, since its hive doesn't match the dispatcher's.\n";
const STARTS_AGAIN = "hive is updated here, so this worker starts again.";

/** The file with the number by which a worker and a dispatcher match. */
const REACH = "src/runner/reach.ts";

/** A clone of hive that doesn't match this one, with an origin that has this one's code since. `latest` is the newest commit there. */
function behindHive(t: TestContext) {
  const repo = clonedHive(t);
  const now = readFileSync(path.join(repo.checkout, REACH), "utf8");
  const before = now.replace(/PROTOCOL = \d+/, "PROTOCOL = 0");
  assert.notEqual(before, now);
  repo.commitToOrigin(REACH, before);
  git(repo.checkout, "pull", "--quiet", "--ff-only");
  return { ...repo, latest: repo.commitToOrigin(REACH, now) };
}

test("a worker whose hive doesn't match updates it, installs its packages, starts again in the same process under its name, and takes runs at once", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  const a = startNamed(t, "a");
  await until("a runs", () => hasBegun(home, "a"));
  const { checkout, latest } = behindHive(t);
  const mini = otherComputer(t, tokenOf(home));
  mini.put("npm", `echo "$PWD: $*, keys: $LINEAR_API_KEY$ANTHROPIC_API_KEY, awake: $HIVE_WORKER_AWAKE" >> "$HOME/npm-ran"`);
  mini.put("caffeinate", 'echo "$$ $*" >> "$HOME/caffeinated"; while kill -0 "$3" 2> /dev/null; do sleep 0.1; done');
  for (const name of KEY_NAMES) mini.env[name] = "made-up";
  const worker = startWorker({ ...mini, cli: path.join(checkout, "src/cli.ts") }, portOf(home), "mini");
  await until("it starts again", () => worker.said().includes(STARTS_AGAIN));
  const b = startNamed(t, "b");
  await until("b runs there", () => hasBegun(mini.home, "b"), 20); // Less than until the dispatcher takes a worker that didn't leave for gone.

  assert.match(worker.said(), new RegExp(`^${REFUSED}Updating hive here, and then this worker starts again\\.\n${STARTS_AGAIN}\nTaking runs of the tests, as mini\\. .*\n$`));
  assert.equal(worker.process.exitCode, null);
  const awake = readFileSync(path.join(mini.home, "caffeinated"), "utf8").split("\n").filter((line) => line.endsWith(` -i -w ${worker.process.pid}`)); // worker.sh has one of its own for b.
  assert.equal(awake.length, 1, "what keeps its Mac awake goes on after the restart, which starts no second one");
  assert.ok(isGoing(worker.process.pid!));
  assert.equal(git(checkout, "rev-parse", "HEAD"), latest);
  assert.equal(readFileSync(path.join(mini.home, "npm-ran"), "utf8"), `${checkout}: install --no-save --ignore-scripts, keys: , awake: \n`, "once, with none of hive's keys, and not as if it were the worker itself");
  assert.ok(said().endsWith(`mini: can't run the tests: ${NO_MATCH}\nmini: was stopped.\nmini: takes runs.\n`), said());
  for (const [run, on] of [[b, mini.home], [a, home]] as const) {
    letEnd(on, run.name);
    assert.equal(await run.ended, 0, run.said());
  }
});

/** A worker in this process, whose hive is the one in `checkout`, or is in none when that is null, and doesn't match, with times so short that a test can wait for them. `npm` is what a stand-in for that does after it has noted that it ran. */
async function workHere(t: TestContext, checkout: string | null, npm = "", lease?: number) {
  const home = ownHome(t, NAMED);
  commands(t, { npm: `echo $$ >> "$HOME/npm-ran"\n${npm}` });
  const dispatcher = await dispatchHere(t, { lease });
  const net = await network(t, portOf(home), (text) => text.replace(/version=\d+/, "version=0"));
  const stop = new AbortController();
  t.after(() => stop.abort());
  let [said, again] = ["", null as boolean | null];
  const working = work({ name: "mini", reach: () => ({ host: HOST, port: net.port, token: tokenOf(home) }), say: (text) => (said += `${text}\n`), stop: stop.signal, hive: checkout === null ? null : codeIn(checkout) }, { again: 200, update: 300 });
  void working.then((is) => (again = is));
  const ran = () => {
    const file = path.join(home, "npm-ran");
    return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
  };
  return { home, dispatcher, said: () => said, /** The process of each npm that ran. */ ran, /** Whether it is to start again, or null while it works. */ again: () => again, stop: () => (stop.abort(), working) };
}

type Repo = ReturnType<typeof behindHive>;

/** The npm of every row, which fails while the file of `noNpm` is there. It runs in the checkout. */
const NPM = `[ -e ../no-npm ] || exit 0
echo "npm warn old" >&2
echo "npm error network is down" >&2
echo "npm error A complete log of this run can be found in: $HOME/.npm/_logs/$$-debug-0.log" >&2
exit 1`;

const noNpm = ({ checkout }: Repo) => path.join(checkout, "../no-npm");

/** Each row is why hive can't be updated, what makes it so, how that is put right, and the reason given. */
const CANNOT: [why: string, spoil: (repo: Repo) => void, mend: (repo: Repo) => void, reason: RegExp][] = [
  ["an edit is in the way", ({ checkout }) => writeFileSync(path.join(checkout, REACH), "Mine"), ({ checkout }) => git(checkout, "checkout", "--quiet", "--", REACH), /main isn't up to date, since git can't pull it: .*src\/runner\/reach\.ts/],
  ["the checkout is on another branch", ({ checkout }) => git(checkout, "switch", "--quiet", "--create", "mine"), ({ checkout }) => git(checkout, "switch", "--quiet", "main"), /the checkout in \S+ is on mine, and not on main\.$/],
  [
    "the checkout is on another branch, and main has the latest",
    ({ checkout }) => (git(checkout, "switch", "--quiet", "--create", "mine"), git(checkout, "fetch", "--quiet", "origin", "main:main")),
    ({ checkout }) => git(checkout, "switch", "--quiet", "main"),
    /the checkout in \S+ is on mine, and not on main\.$/,
  ],
  ["origin can't be reached", ({ checkout, origin }) => git(checkout, "remote", "set-url", "origin", `${origin}-gone`), ({ checkout, origin }) => git(checkout, "remote", "set-url", "origin", origin), /GitHub couldn't be asked for the repo's default branch: ./],
  ["npm install fails", (repo) => writeFileSync(noNpm(repo), ""), (repo) => rmSync(noNpm(repo)), /npm install failed: npm error network is down$/],
];

for (const [why, spoil, mend, reason] of CANNOT) {
  test(`when ${why}, a worker says once why it can't update hive, as does the dispatcher, leaves the work there, and updates it once it can`, async (t) => {
    const repo = behindHive(t);
    const { checkout, latest } = repo;
    spoil(repo);
    const state = () => [git(checkout, "rev-parse", "HEAD"), git(checkout, "for-each-ref", "refs/heads"), git(checkout, "branch", "--show-current"), git(checkout, "status", "--porcelain"), readFileSync(path.join(checkout, REACH), "utf8")];
    const before = state();
    const worker = await workHere(t, checkout, NPM);
    await until("it says why", () => worker.said().includes("Trying that again about once a minute until it works.\n"));
    await setTimeout(1500); // It has tried again.
    assert.equal(worker.again(), null);

    const [, given] = /^hive can't be updated here: (.*)$/m.exec(worker.said())!;
    assert.match(given!, reason);
    const text = `hive can't be updated here: ${given}`;
    assert.equal(worker.said(), `${REFUSED}Updating hive here, and then this worker starts again.\n${REFUSED}${text}\nTrying that again about once a minute until it works.\n`);
    const told = `can't run the tests: ${NO_MATCH}`;
    assert.deepEqual(worker.dispatcher.said().split("\n").filter((line) => line.startsWith("mini: ")), [`mini: ${told}`, `mini: ${told} It says: ${text}`]);
    const row = (await lineNow()).rows.find(({ name }) => name === "mini");
    assert.deepEqual([row?.state, row?.more], ["unreachable", `${told} It says: ${text}`]);
    if (why.startsWith("npm")) assert.ok(worker.ran().length > 1, "it has tried npm again, though hive was pulled before");
    else assert.deepEqual([state(), worker.ran()], [before, []]);

    mend(repo);
    await until("it is to start again", () => worker.again() === true);
    assert.equal(git(checkout, "rev-parse", "main"), latest);
    assert.equal(git(checkout, "rev-parse", "HEAD"), latest);
    assert.ok(worker.said().endsWith(`${STARTS_AGAIN}\n`), worker.said());
    assert.ok(worker.dispatcher.said().endsWith("mini: was stopped.\n"), worker.dispatcher.said());
  });
}

test("a worker whose hive isn't in a checkout of its own says that it can't update it", async (t) => {
  const worker = await workHere(t, null);
  await until("it says so", () => worker.said().includes(`${REFUSED}hive can't be updated here: it isn't in a git checkout of its own.\n`));
  assert.equal(await worker.stop(), false);
});

test("a worker whose hive is the latest and still doesn't match says so once, and doesn't start again", async (t) => {
  const { checkout, commitToOrigin } = clonedHive(t);
  const latest = commitToOrigin("README.md"); // Newer, but with no other code.
  const worker = await workHere(t, checkout);
  const text = "This is the latest hive, so the dispatcher's may be an older one. Update hive on its computer, and it starts itself again.";
  await until("it says so", () => worker.said().includes(text));
  await setTimeout(2000); // It has tried again.
  assert.deepEqual([worker.again(), worker.ran(), git(checkout, "rev-parse", "HEAD")], [null, [], latest]);
  for (const said of [worker.said(), worker.dispatcher.said()]) assert.equal(said.split(text).length, 2, said);
  assert.equal(await worker.stop(), false);
});

test("while npm install runs, the dispatcher still hears from the worker, and a stop ends both at once", async (t) => {
  const { checkout } = behindHive(t);
  const worker = await workHere(t, checkout, "exec sleep 60", 2000);
  await until("npm runs", () => worker.ran().length === 1);
  await setTimeout(4000); // Longer than a worker that isn't heard from is taken to be there.
  assert.ok(!worker.dispatcher.said().includes("hasn't been heard from"), worker.dispatcher.said());
  const [npm] = worker.ran();
  assert.ok(isGoing(npm!));
  assert.equal(await worker.stop(), false);
  await until("npm has ended", () => !isGoing(npm!), 5);
  assert.ok(!worker.said().includes(STARTS_AGAIN), worker.said());
});
