// The worker of the dispatcher's own computer, which the dispatcher starts as a
// process of its own. It ends once the dispatcher has, after it has stopped the
// tests.

import { inspect } from "node:util";
import { plain } from "../plain.ts";
import { OWN, dispatcherHere, tokenHere } from "./reach.ts";
import { work } from "./worker.ts";

process.on("uncaughtException", (error) => {
  console.error(plain(inspect(error)));
  process.exit(1);
});

const stop = new AbortController();
process.on("disconnect", () => stop.abort()); // The dispatcher has ended, or stops.
if (!process.connected) stop.abort();

await work({
  name: OWN,
  reach: () => {
    const dispatcher = dispatcherHere();
    if (dispatcher === null) throw new Error("it isn't running");
    return { ...dispatcher, token: tokenHere() }; // As any other worker.
  },
  say: () => {}, // It has the dispatcher's terminal, where the dispatcher says how each worker stands.
  stop: stop.signal,
});
process.exit();
