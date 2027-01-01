// Starts hive: test, dispatcher
// Runs of all the tests with no dispatcher, which take turns on the computer.

import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { runRoutine } from "../../src/routine/routine.ts";
import { TURN_TAKEN, takeTurn } from "../../src/runner/turn.ts";
import { treeOf } from "../../src/card/log.ts";
import { git } from "../../src/git/git.ts";
import { TO_RUN, readTests, runsHere } from "../../src/runner/tests-report.ts";
import { HERE, RUNS_HERE, cardAt, dispatcherIn, hasBegun, letEnd, logOf, ownHome, repoWithFile, startTest, test, until } from "../dispatching.ts";
import type { Started } from "../dispatching.ts";
import { fetchShipped, shippedRoutine } from "../factory/shipped-shared.ts";
import { answered, commands } from "../fake-claude.ts";
import { remember } from "../leftovers.ts";
import { SIGN, screensOf } from "../pictures-made.ts";

/** What hive test says of a run that waits for its turn. */
const TAKEN = `${RUNS_HERE}${TURN_TAKEN}\n`;

/** Tests that note in the home folder that they have begun, by the name in the checkout's file, or `routine` with none, and go on until they are let end. */
const NAMED = `n=$(cat name 2> /dev/null || echo routine)
touch "$HOME/$n"
until [ -e "$HOME/go-$n" ]; do sleep 0.05; done`;

/** A run that a test has started. */
interface Turn {
  name: string;
  /** Its checkout, once it waits or runs. */
  folder: () => string;
  /** Whether it waits for its turn, by what hive has noted or said. */
  waits: () => boolean;
  /** Waits until it has passed. */
  passed: () => Promise<void>;
  /** What hive test printed, in all. */
  said: () => string;
  /** What hive test prints of the run in the end, after `waited`, which is what it says when no routine started it. */
  says: (waited: string) => string;
  /** The checkout with the log, or null for a run by hand, which has no line there. */
  logs: string | null;
}

/** What the run called `name` says and how it ended, for one that a test started itself. */
const own = (name: string, { checkout, said, ended, doing }: Started, logs: string | null): Turn => ({
  name,
  folder: () => checkout,
  waits: () => doing() === TO_RUN && said() === TAKEN,
  passed: async () => assert.equal(await ended, 0, said()),
  said,
  says: (waited) => waited,
  logs,
});

type Who = "by hand" | "by a card's step" | "by a routine";

/** Starts a run of all the tests in a checkout of its own. */
const START: Record<Who, (t: TestContext) => Turn> = {
  "by hand": (t) => {
    const { checkout } = repoWithFile(t);
    writeFileSync(path.join(checkout, "name"), "hand");
    return own("hand", startTest(t, checkout), null);
  },
  "by a card's step": (t) => {
    const { repo, folder } = cardAt(t, "card");
    return own("card", startTest(t, folder), repo);
  },
  "by a routine": (t) => {
    fetchShipped(homedir()); // The test has a home of its own.
    const folder = commands(t, { claude: `here=$(dirname "$0"); hive test > "$here/said" 2>&1; cp -R .hive-runs "$here/given"; printf '%s' '${answered("s1", { report: "None is flaky.", card: null })}'` });
    const { checkout } = repoWithFile(t);
    const report = runRoutine(shippedRoutine("flaky-tests"), checkout);
    const said = () => readFileSync(path.join(folder, "said"), "utf8");
    /** The routine has a worktree of its own, beside the main folder, or none yet. */
    const own = () => git(checkout, "worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree ")).map((line) => line.slice("worktree ".length))[1];
    return {
      name: "routine",
      folder: () => own()!,
      waits: () => {
        const at = own();
        return at !== undefined && readTests(at)?.doing === TO_RUN && !runsHere(at);
      },
      passed: async () => {
        assert.match((await report)!.text, /^1 run on \w+: 1 passed, 0 failed\./);
        assert.equal(readFileSync(path.join(folder, "given/run-1.txt"), "utf8"), "", "what it keeps doesn't say it either");
      },
      said: () => said().replace(/^Run 1 passed, in \d+ seconds?, on .*\. All that it printed is in .*\n$/, "its run passed"),
      says: () => "its run passed",
      logs: checkout,
    };
  },
};

/** Each row is who started the run that has the turn, and who the one that waits for it. */
const PAIRS: [first: Who, second: Who][] = [
  ["by hand", "by a card's step"],
  ["by a card's step", "by a routine"],
  ["by a routine", "by hand"],
];

for (const [first, second] of PAIRS) {
  test(`with no dispatcher, a run of all the tests ${second} waits until one ${first} in another checkout has ended, says so unless a routine started it, and is the only one of them that the log has a wait for`, async (t) => {
    const home = ownHome(t, NAMED);
    const has = START[first](t);
    await until("the first runs", () => hasBegun(home, has.name));
    const other = START[second](t);
    await until("the second waits", other.waits);
    await setTimeout(2500); // It has looked again, more than once.
    assert.ok(!hasBegun(home, other.name), "it still waits");
    letEnd(home, has.name);
    await has.passed();
    await until("the second runs", () => hasBegun(home, other.name));
    assert.ok(runsHere(other.folder()), "hive no longer has it noted as one that waits");
    letEnd(home, other.name);
    await other.passed();
    assert.equal(has.said(), has.says(RUNS_HERE));
    assert.equal(other.said(), other.says(TAKEN), "it says so once");

    const endOf = ({ logs }: Turn) => (logs === null ? null : logOf(logs).find(({ event }) => event === "passed")!);
    const [firsts, seconds] = [endOf(has), endOf(other)];
    if (firsts !== null) assert.deepEqual([firsts.turn, firsts.waited], [undefined, undefined]);
    if (seconds !== null) {
      assert.ok(Number.isInteger(seconds.turn) && seconds.turn! >= 2 && seconds.turn! <= seconds.seconds!, `${seconds.turn} of ${seconds.seconds} seconds`);
      assert.equal(seconds.waited, undefined);
    }
  });
}

/** Commits all that `folder` has, with a new file. */
function commitAll(folder: string): void {
  writeFileSync(path.join(folder, "fix"), "");
  git(folder, "add", "--all");
  git(folder, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "--quiet", "--message=A fix");
}

/** Each row is who started the run that waits, whether its checkout has changes that aren't committed then, and what changes there while it waits, after which that is the other way round. */
const CHANGED: [who: Who, uncommitted: true | undefined, change: (folder: string) => void][] = [
  ["by a card's step", true, commitAll],
  ["by a routine", undefined, (folder) => {
    commitAll(folder);
    writeFileSync(path.join(folder, "more"), "");
  }],
];

for (const [who, uncommitted, change] of CHANGED) {
  test(`the log has the commit, the uncommitted changes and the tree that the tests ran on as how a run ${who} ended that waited for its turn, when all three changed while it waited`, async (t) => {
    const home = ownHome(t, NAMED);
    const { free } = await takeTurn(assert.fail);
    t.after(free);
    const run = START[who](t);
    await until("it waits", run.waits);
    const folder = run.folder();
    const code = () => [git(folder, "rev-parse", "HEAD"), treeOf(folder)];
    const before = code();
    change(folder);
    const after = code();
    assert.ok(before.every((one, i) => one !== after[i]), "the commit and the tree changed");
    free();
    letEnd(home, run.name);
    await run.passed();
    assert.deepEqual(logOf(run.logs!).map((line) => [line.event, line.uncommitted, line.commit, line.tree]), [["started", uncommitted, ...before], ["passed", uncommitted ? undefined : true, ...after]]);
  });
}

test("the pictures of a run that waited for its turn are of the commit that the checkout had once it ran", async (t) => {
  const home = ownHome(t, `${NAMED}\n${SIGN} > "\${HIVE_TESTS_PICTURES:?}/one.png"`);
  const { free } = await takeTurn(assert.fail);
  t.after(free);
  const run = START["by hand"](t);
  await until("it waits", run.waits);
  const folder = run.folder();
  const before = git(folder, "rev-parse", "HEAD");
  commitAll(folder);
  const after = git(folder, "rev-parse", "HEAD");
  assert.notEqual(after, before);
  free();
  letEnd(home, run.name);
  await run.passed();
  const { commit, uncommitted } = JSON.parse(readFileSync(path.join(screensOf(folder), "run.json"), "utf8")) as Record<string, unknown>;
  assert.deepEqual([commit, uncommitted], [after, false]);
});

/** A run of the tests called `name`, by hand in a repo of its own. */
function startOwn(t: TestContext, name: string, ...areas: string[]): Started {
  const { checkout } = repoWithFile(t);
  writeFileSync(path.join(checkout, "name"), name);
  return startTest(t, checkout, ...areas);
}

/** Each row is the areas of the run that goes on, and those of the one that starts then. */
const BESIDE: [what: string, first: string[], second: string[]][] = [
  ["a run of an area goes beside one of all the tests", [], ["x"]],
  ["a run of all the tests goes beside one of an area", ["x"], []],
];

for (const [what, first, second] of BESIDE) {
  test(`with no dispatcher, ${what}, and doesn't wait`, async (t) => {
    const home = ownHome(t, NAMED);
    const a = startOwn(t, "a", ...first);
    await until("the first runs", () => hasBegun(home, "a"));
    letEnd(home, "b");
    const b = startOwn(t, "b", ...second);
    assert.equal(await b.ended, 0, b.said());
    assert.equal(b.said(), RUNS_HERE);
    assert.equal(a.process.exitCode, null, "the first still runs");
    letEnd(home, "a");
    assert.equal(await a.ended, 0, a.said());
  });
}

test("a run of all the tests that a dispatcher takes doesn't wait for one that began with none", async (t) => {
  const home = ownHome(t, NAMED.replace("$(cat name 2> /dev/null || echo routine)", "$(cat name)"));
  const a = startOwn(t, "a");
  await until("the first runs", () => hasBegun(home, "a"));
  await dispatcherIn(home);
  letEnd(home, "b");
  const b = startOwn(t, "b");
  assert.equal(await b.ended, 0, b.said());
  assert.ok(b.said().endsWith(HERE) && !b.said().includes(TURN_TAKEN), b.said());
  assert.equal(a.process.exitCode, null, "the first still runs");
  letEnd(home, "a");
  assert.equal(await a.ended, 0, a.said());
});

for (const killed of ["had the turn", "waited for it"] as const) {
  test(`with no dispatcher, a hive that was killed while it ${killed} holds up no other run`, async (t) => {
    const home = ownHome(t, NAMED);
    const a = startOwn(t, "a");
    await until("a runs", () => hasBegun(home, "a"));
    const b = startOwn(t, "b");
    await until("b waits", () => b.said() === TAKEN);
    remember();
    const { process: running } = killed === "had the turn" ? a : b;
    const exited = once(running, "exit"); // Its tests go on, and hold its output open.
    running.kill("SIGKILL");
    await exited;
    if (killed === "had the turn") {
      await until("b runs", () => hasBegun(home, "b"));
      letEnd(home, "b");
      assert.equal(await b.ended, 0, b.said());
      return;
    }
    const c = startOwn(t, "c");
    await until("c waits", () => c.said() === TAKEN);
    letEnd(home, "a");
    assert.equal(await a.ended, 0, a.said());
    await until("c runs", () => hasBegun(home, "c"));
    letEnd(home, "c");
    assert.equal(await c.ended, 0, c.said());
    assert.ok(!hasBegun(home, "b"), "the one that was killed never ran");
  });
}

test("while ps can't say whether another run has the turn, a run of all the tests says so and looks again", async (t) => {
  const home = ownHome(t, NAMED);
  const { free } = await takeTurn(assert.fail);
  t.after(free);
  const folder = commands(t, { ps: `case "$*" in *"-p ${process.pid}") [ ! -e "$(dirname "$0")/fails" ] || { echo "ps: no more processes" >&2; exit 1; } ;; esac\nPATH="${process.env.PATH}" exec ps "$@"` });
  writeFileSync(path.join(folder, "fails"), "");
  const a = startOwn(t, "a");
  const says = `${RUNS_HERE}Couldn't tell whether a run of all the tests goes on on this computer, since ps failed: ps: no more processes. hive looks again each second until ps can say.\n`;
  await until("it says so", () => a.said() === says);
  rmSync(path.join(folder, "fails"));
  await until("it waits for its turn", () => a.said() === `${says}${TURN_TAKEN}\n`);
  assert.ok(!existsSync(path.join(home, "a")));
  free();
  letEnd(home, "a");
  assert.equal(await a.ended, 0, a.said());
  assert.equal(a.said(), `${says}${TURN_TAKEN}\n`);
});
