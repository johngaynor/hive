// Starts hive: dispatcher, test
// A dispatcher that starts itself again, since hive's code changed, is stopped
// partway through, and leaves nothing behind.

import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { dispatcherOf } from "../../src/runner/reach.ts";
import { NAMED, hasBegun, isGoing, startNamed, startedBy } from "../dispatching.ts";
import { STOPS } from "../fake-cli.ts";
import { remember } from "../leftovers.ts";
import { CHANGED, dispatcherOfClone, starts, test, until } from "./dispatcher-restart-shared.ts";

/** Each row is when a dispatcher that starts itself again is stopped, by what it has said and whether its lock is there. */
const STOPPED_WHEN: [when: string, isSo: (said: string, isLocked: boolean) => boolean][] = [
  ["while the tests of its own worker still stop", (said) => said.includes(CHANGED)],
  ["once it has let go of its lock", (said, isLocked) => said.includes(CHANGED) && !isLocked],
  ["once the new code runs", (said) => starts(said) === 2],
];

for (const [when, isSo] of STOPPED_WHEN) {
  for (const [how, stop] of STOPS) {
    test(`a dispatcher that starts itself again is stopped by ${how} ${when}, and leaves nothing behind`, async (t) => {
      const { home, process: dispatcher, said, worker, merge } = await dispatcherOfClone(t, `trap 'sleep 2; exit 1' TERM\n${NAMED}`);
      const a = startNamed(t, "a");
      await until("a runs", () => hasBegun(home, "a"));
      const left = [worker(), startedBy(home, "a")];
      remember();
      const ended = once(dispatcher, "close");
      merge("src/new.ts", "");
      await until(when, () => isSo(said(), existsSync(path.join(home, ".hive/dispatcher/lock"))));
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
