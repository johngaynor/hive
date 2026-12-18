// Prints whether hive web runs on this computer and answers, as JSON, for the Web
// tab to draw. It goes by the lock that a hive web holds, and then asks it what its
// page asks, so one that hangs doesn't pass for one that works.

import { once } from "node:events";
import { request } from "node:http";
import { text } from "node:stream/consumers";
import { GIVE_UP } from "../../../src/page.js";
import { HOST } from "../../../src/reach.ts";
import { runningWeb, webOf } from "../../../src/web.ts";

/** How hive web stands: none runs, or one runs on `port` as the process `pid` but doesn't answer, and why, or it answers on `port`. */
export type Web = { state: "off" } | { state: "silent"; port: number; pid: number; why: string } | { state: "on"; port: number };

/** How hive web stands now. It has `limit` milliseconds to answer. */
export async function webNow(limit = GIVE_UP): Promise<Web> {
  const running = runningWeb();
  if (running === null) return { state: "off" };
  const { port, pid } = running;
  const why = await whySilent(port, limit);
  if (why === null) return { state: "on", port };
  return webOf(port) === null ? { state: "off" } : { state: "silent", port, pid, why }; // It may have been stopped meanwhile.
}

/** Why the hive web on that port gives no whole answer, or null when it does. */
async function whySilent(port: number, limit: number): Promise<string | null> {
  const signal = AbortSignal.timeout(limit);
  try {
    const asking = request({ host: HOST, port, path: "/state", agent: false, signal }); // Not with fetch, which refuses some ports.
    const answered = once(asking, "response");
    asking.end();
    const [answer] = await answered;
    await text(answer);
    return answer.statusCode === 200 ? null : `it answered with ${answer.statusCode}`;
  } catch (error) {
    return signal.aborted ? `it gave no answer in ${limit / 1000} seconds` : (error as Error).message;
  }
}

if (import.meta.main) console.log(JSON.stringify(await webNow()));
