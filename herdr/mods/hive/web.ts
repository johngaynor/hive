// Prints whether hive web runs on this computer and answers, and what its page
// shows, as JSON, for the Web tab to draw. It goes by the lock that a hive web
// holds, and then asks it what its page asks, so one that hangs doesn't pass for
// one that works.

import { once } from "node:events";
import { request } from "node:http";
import { text } from "node:stream/consumers";
import { GIVE_UP } from "../../../src/page.js";
import { HOST } from "../../../src/reach.ts";
import type { Shows } from "../../../src/shows.ts";
import { runningWeb, webOf } from "../../../src/web.ts";

/** How hive web stands: none runs, or one runs on `port` as the process `pid` but doesn't answer, and why, or one answers on `port` but is of a hive that had no description yet, or it gave what its page shows, at that time in milliseconds since 1970. */
export type Web = { state: "off" } | { state: "silent"; port: number; pid: number; why: string } | { state: "older"; port: number } | { state: "on"; port: number; at: number; page: Shows };

/** How hive web stands now. It has `limit` milliseconds to answer. */
export async function webNow(limit = GIVE_UP): Promise<Web> {
  const running = runningWeb();
  if (running === null) return { state: "off" };
  const { port, pid } = running;
  const answer = await ask(port, limit);
  if ("page" in answer) return { state: "on", port, at: Date.now(), page: answer.page };
  if (webOf(port) === null) return { state: "off" }; // It may have been stopped meanwhile.
  return "why" in answer ? { state: "silent", port, pid, why: answer.why } : { state: "older", port };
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
