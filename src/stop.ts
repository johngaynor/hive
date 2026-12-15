// Stops what a hive runs from another process, by interrupting it as Ctrl-C does
// in its terminal.

import { execFileSync } from "node:child_process";
import { setTimeout } from "node:timers/promises";
import { HiveError } from "./error.ts";
import { agentLeftIn, runnerOf, watchOf } from "./store.ts";

/** How long a hive and its agent get to end. The Dashboard gives a watch as long. */
const MOST_SECONDS = 20;

/** Sends SIGINT to the process group that `pid` is in, so that the sessions it runs hear it too. It throws when there is no such process. */
export function interrupt(pid: number): void {
  const group = parseInt(execFileSync("ps", ["-o", "pgid=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  process.kill(-group, "SIGINT");
}

/**
 * Waits long enough for this process to hear an interrupt that has come. One
 * that comes while hive waits for a git is heard only after that, and the git
 * gets it too, so what goes wrong by it is seen first. Nothing that an interrupt
 * should keep from happening may come between such a git and this.
 */
export async function hearInterrupt(): Promise<void> {
  await setTimeout(100);
}

/** Interrupts the hive that runs the card in `checkout`, and waits until it and its agent have ended. Throws a HiveError with the reason when it can't. */
export async function stopRun(checkout: string): Promise<void> {
  const pid = runnerOf(checkout);
  if (pid === null) throw notRunning(checkout);
  if (pid === watchOf(checkout)?.pid) {
    throw new HiveError("hive watch is running this card, so it stops only with the watch: press Ctrl-C in the watch's terminal, or Stop in Herdr.");
  }
  try {
    interrupt(pid);
  } catch (error) {
    if (runnerOf(checkout) !== pid) throw notRunning(checkout); // It ended by itself just now.
    throw new HiveError(`This card couldn't be stopped: ${(error as Error).message.split("\n")[0]}`);
  }

  const end = Date.now() + MOST_SECONDS * 1000;
  // Another hive may take the card up as soon as this one has let go of it, and that one isn't to be waited for.
  const isGoing = () => runnerOf(checkout) === pid || agentLeftIn(checkout) !== null;
  while (isGoing()) {
    if (Date.now() > end) {
      const agent = agentLeftIn(checkout);
      throw agent === null ? new HiveError(`The hive that runs this card was interrupted, but it hasn't ended. Wait until it does, or stop it with:\n  kill ${pid}`) : agentLeft(agent);
    }
    await setTimeout(100);
  }
}

/** Why nothing can be stopped in `checkout`, where no hive runs the card. */
function notRunning(checkout: string): HiveError {
  const agent = agentLeftIn(checkout);
  return agent === null ? new HiveError("This card isn't running, so there is nothing to stop.") : agentLeft(agent);
}

/** Says that `agent`, a process, is still at work though its hive is gone. */
export function agentLeft(agent: number): HiveError {
  return new HiveError(`The hive that ran this card was stopped, but its agent is still at work. Wait until it ends, or stop it with:\n  kill ${agent}`);
}
