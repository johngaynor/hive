// Starts hive: dispatcher, test
// A dispatcher that starts itself again, since hive's code changed, is stopped
// partway through, and leaves nothing behind.

import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { dispatcherOf } from "../../src/runner/reach.ts";
import { NAMED, hasBegun, isGoing, startNamed, startedBy } from "../dispatching.ts";
import { commands } from "../fake-claude.ts";
import { STOPS } from "../fake-cli.ts";
import { remember } from "../leftovers.ts";
import { CHANGED, dispatcherOfClone, starts, test, until } from "./dispatcher-restart-shared.ts";

/** A ps that, once the home folder has the file "hold", waits until it is stopped when a process asks it about itself, as a hive that takes a lock does, and makes the file "asks" first. */
const HOLDS = `for last; do :; done
[ ! -e "$HOME/hold" ] || [ "$last" != "$PPID" ] || { touch "$HOME/asks"; exec sleep 60; }
PATH="${process.env.PATH}" exec ps "$@"`;
const ASKS = "while the new code asks ps about itself for its lock";

/** Each row is when a dispatcher that starts itself again is stopped, by what it has said, whether its lock is there and whether HOLDS holds it. */
const STOPPED_WHEN: [when: string, isSo: (said: string, isLocked: boolean, asks: boolean) => boolean][] = [
  ["while the tests of its own worker still stop", (said) => said.includes(CHANGED)],
  ["once it has let go of its lock", (said, isLocked) => said.includes(CHANGED) && !isLocked],
  [ASKS, (_said, _isLocked, asks) => asks],
  ["once the new code runs", (said) => starts(said) === 2],
];

for (const [when, isSo] of STOPPED_WHEN) {
  for (const [how, stop] of STOPS) {
    test(`a dispatcher that starts itself again is stopped by ${how} ${when}, and leaves nothing behind`, async (t) => {
      if (when === ASKS) commands(t, { ps: HOLDS });
      const { home, process:dispatcher, said, worker, merge } = await dispatcherOfClone(t, `trap 'sleep 2; exit 1' TERM\n${NAMED}`);
      const a = startNamed(t, "a");
      await until("a runs", () => hasBegun(home, "a"));
      const left = [worker(), startedBy(home, "a")];
      remember();
      const ended = once(dispatcher, "close");
      if (when === ASKS) writeFileSync(path.join(home, "hold"), "");
      merge("src/new.ts", "");
      await until(when, () => isSo(said(), existsSync(path.join(home, ".hive/dispatcher/lock")), existsSync(path.join(home, "asks"))));
      if (starts(said()) === 2) left.push(worker());
      remember();
      stop(dispatcher.pid!);
      const [code, signal] = await ended;
      assert.ok(code === 130 || signal === "SIGINT", `${code} ${signal} ${said()}`); // The signal ends it when the new code doesn't listen yet.
      if (when.startsWith("while")) assert.deepEqual([code, starts(said())], [130, 1], "it doesn't start again");
      await until("nothing is left", () => !left.some(isGoing) && readdirSync(path.join(home, "hive-tests")).length === 0);
      assert.equal(dispatcherOf(), null);
      a.process.kill("SIGTERM");
      await a.ended;
    });
  }
}
