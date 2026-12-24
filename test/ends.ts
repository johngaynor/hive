// Has the process of a test file pass on what each test reports before the next one
// starts, also when none of them waits for anything. And ends that process a few
// seconds after its last test, when a test has left something open that would keep
// it going, such as the timer of one that hung. run.ts loads this in the process of
// each file, before the file itself.

import { after, beforeEach } from "node:test";
import { setImmediate } from "node:timers/promises";

/** How long the file has to pass on what its tests have reported, in milliseconds. Node's own force exit gives it no time, and loses some of it. */
const TIME = 3000;

// hive starts another hive with the options of its own process. One that a test starts is to have none of what run.ts gives the file, or it would load this too.
process.execArgv.length = 0;

// Node passes on what a test reports only once the process gets back to its event loop, which tests that only block never do. It isn't an afterEach, since Node runs that before the test itself is reported.
beforeEach(() => setImmediate());

// The timer itself keeps no process going, so a file that has left nothing open ends by itself, at once.
after(() => void setTimeout(() => process.exit(), TIME).unref());
