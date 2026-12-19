// Prints whether hive web runs on this computer and answers, and what its page
// shows, as JSON, for the Web view to draw. It goes by the lock that a hive web
// holds, and then asks it what its page asks, so one that hangs doesn't pass for
// one that works.

import { once } from "node:events";
import { request } from "node:http";
import path from "node:path";
import { text } from "node:stream/consumers";
import { GIVE_UP } from "../../../src/page.js";
import { HOST } from "../../../src/reach.ts";
import type { Shows } from "../../../src/shows.ts";
import { runningWeb, webOf } from "../../../src/web.ts";

/** The command that starts hive web, with the hive that this is part of, which the panel is linked from. */
const START = ["node", path.join(import.meta.dirname, "../../../src/cli.ts"), "web"];

/** One that runs, on `port`, as the process `pid`, since then in milliseconds since 1970. */
type Runs = { port: number; pid: number; since: number };

/**
 * How hive web stands, with `start`, the command that starts one: none runs, or
 * one runs but doesn't answer, and why, or one answers but is of a hive that had
 * no description yet, or it gave what its page shows, at that time in
 * milliseconds since 1970.
 */
export type Web = { start: string[] } & ({ state: "off" } | ({ state: "silent"; why: string } & Runs) | ({ state: "older" } & Runs) | ({ state: "on"; at: number; page: Shows } & Runs));

/** How hive web stands now. It has `limit` milliseconds to answer. */
export async function webNow(limit = GIVE_UP): Promise<Web> {
  const start = START;
  const running = runningWeb();
  if (running === null) return { state: "off", start };
  const runs = { port: running.port, pid: running.pid, since: running.since.getTime() };
  const answer = await ask(runs.port, limit);
  if ("page" in answer) return { state: "on", ...runs, at: Date.now(), page: answer.page, start };
  if (webOf(runs.port) === null) return { state: "off", start }; // It may have been stopped meanwhile.
  return "why" in answer ? { state: "silent", ...runs, why: answer.why, start } : { state: "older", ...runs, start };
}

/** What the page of the hive web on that port shows, or that it has no such path, or why it gives no whole answer. */
async function ask(port: number, limit: number): Promise<{ page: Shows } | { older: true } | { why: string }> {
  const signal = AbortSignal.timeout(limit);
  try {
    const asking = request({ host: HOST, port, path: "/page.json", agent: false, signal }); // Not with fetch, which refuses some ports.
    const answered = once(asking, "response");
    asking.end();
    const [answer] = await answered;
    const body = await text(answer);
    if (answer.statusCode === 404) return { older: true };
    return answer.statusCode === 200 ? { page: JSON.parse(body) as Shows } : { why: `it answered with ${answer.statusCode}` };
  } catch (error) {
    return { why: signal.aborted ? `it gave no answer in ${limit / 1000} seconds` : (error as Error).message };
  }
}

if (import.meta.main) console.log(JSON.stringify(await webNow()));
