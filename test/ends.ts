// Ends the process of a test file a few seconds after its last test, when a test
// has left something open that would keep it going, such as the timer of one that
// hung. run.ts loads this in the process of each file, before the file itself.

import { after } from "node:test";

/** How long the file has to pass on what its tests have reported, in milliseconds. Node's own force exit gives it no time, and loses some of it. */
const TIME = 3000;

// hive starts another hive with the options of its own process. One that a test starts is to have none of what run.ts gives the file, or it would load this too.
process.execArgv.length = 0;

// The timer itself keeps no process going, so a file that has left nothing open ends by itself, at once.
after(() => void setTimeout(() => process.exit(), TIME).unref());
