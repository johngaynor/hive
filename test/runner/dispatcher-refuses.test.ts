// Starts hive: dispatcher, worker, test
// The workers that get no runs at all. Those that get some runs and not others
// are in dispatcher-refuses-partly.test.ts, and the other tests of the workers in
// the worker-*.test.ts files. They are files of their own, since node gives each
// whole file to one shard.

import assert from "node:assert/strict";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { git } from "../../src/git/git.ts";
import { NAMED, WAITS, didFor, finish, hasBegun, keepBusy, otherComputer, portOf, startDispatcher, startNamed, startWorker, test, tokenOf, until } from "../dispatching.ts";
import type { Computer } from "../dispatching.ts";
import { clonedHive } from "../fake-claude.ts";
import { NAME_TAKEN, NO_TOKEN, nameThisMac } from "./dispatcher-shared.ts";

/** Each row is why a worker can't do runs, what makes it so, what it says, and what the dispatcher says. Only its terminal has the ones about the token, since anyone on the network can send those. */
const UNABLE: [why: string, set: (mini: Computer) => void, says: string, dispatcherSays: string][] = [
  ["it has no just", ({ env, home, put }) => (put("no-just", "exit 1"), (env.SHELL = path.join(home, "bin/no-just"))), "This machine can't run the tests: just isn't installed", "just isn't installed"],
  ["its git doesn't work", ({ put }) => put("git", "echo 'xcrun: error' >&2; exit 1"), "This machine can't run the tests: git doesn't work: xcrun: error", "git doesn't work: xcrun: error"],
  ["it has no token", ({ home }) => rmSync(path.join(home, ".hive/dispatcher/token")), NO_TOKEN, "it has no token."],
  ["its token is wrong", ({ home }) => writeFileSync(path.join(home, ".hive/dispatcher/token"), "another"), NO_TOKEN, "its token isn't this dispatcher's."],
  ["the dispatcher's own computer has its name, with a user, .local and capitals", () => nameThisMac("You@Mini.local"), `The dispatcher refuses this machine: ${NAME_TAKEN}`, NAME_TAKEN],
];

for (const [why, set, says, dispatcherSays] of UNABLE) {
  test(`a worker takes no runs when ${why}, and says so in its own terminal and in the dispatcher's, once, and doesn't update its hive`, async (t) => {
    const { home, said } = await startDispatcher(t, NAMED);
    const a = await keepBusy(t, home);
    const { checkout, commitToOrigin } = clonedHive(t);
    const before = git(checkout, "rev-parse", "HEAD");
    commitToOrigin("src/new.ts", "");
    const mini = { ...otherComputer(t, tokenOf(home)), cli: path.join(checkout, "src/cli.ts") };
    mini.put("npm", 'touch "$HOME/npm-ran"');
    set(mini);
    const worker = startWorker(mini, portOf(home), "mini");
    await until("both say so", () => worker.said().includes(says) && said().includes(`mini: can't run the tests: ${dispatcherSays}`));
    const b = startNamed(t, "b");
    await until("b waits", () => b.said() === WAITS);
    await setTimeout(6000); // It has tried again.
    assert.deepEqual([hasBegun(mini.home, "b"), b.said()], [false, WAITS]);
    assert.deepEqual([worker.said().split(says).length, said().split("mini: ").length], [2, 2]);
    const did = didFor(home, "mini");
    assert.deepEqual([did.length, did.every((line) => line.startsWith(`mini: Can't run the tests: ${dispatcherSays}`))], [says === NO_TOKEN ? 0 : 1, true], did.join("\n"));
    assert.deepEqual([git(checkout, "rev-parse", "HEAD"), existsSync(path.join(mini.home, "npm-ran"))], [before, false]);
    await finish(a, home);
    await finish(b, home);
  });
}
