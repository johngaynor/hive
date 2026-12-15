// Interrupts the process group of a pid, as Ctrl-C does in its terminal, so that
// a watch and the sessions it runs hear it. The panel runs this for Stop.

import { execFileSync } from "node:child_process";

/** Sends SIGINT to the group that `pid` is in. It throws when there is no such process. */
export function stop(pid: number): void {
  const group = parseInt(execFileSync("ps", ["-o", "pgid=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  process.kill(-group, "SIGINT");
}

if (import.meta.main) {
  const pid = Number(process.argv[2]);
  try {
    if (!Number.isInteger(pid) || pid <= 1) throw new Error(`${process.argv[2]} is no process id`);
    stop(pid);
  } catch (error) {
    console.error(`Couldn't stop it: ${(error as Error).message.split("\n")[0]}`);
    process.exit(1);
  }
}
