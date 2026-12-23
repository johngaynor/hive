// What the tests of hive's sandbox on a Mac share: whether there is one, whether
// they are in it already, and a way to start hive where it can't start.

import { existsSync, readFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { breakPs } from "./fake-claude.ts";

/** What sandboxes the tests on a Mac. */
export const SANDBOX = "/usr/bin/sandbox-exec";
export const HAS_SANDBOX = existsSync(SANDBOX);

/** Whether this runs in hive's sandbox already, as hive's own tests do through a dispatcher on a Mac. A sandbox can't start inside that one. */
export function isSealed(): boolean {
  const mark = process.env.HIVE_SANDBOX;
  if (mark === undefined) return false;
  try {
    readFileSync(mark);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * How to start `command` on a Mac so that hive's sandbox can't start in it, since
 * it is in another one, and ps can run there or not. `readable` is a file that
 * can be read. In hive's sandbox, HIVE_SANDBOX names that, which isn't hive's mark.
 */
export function whereNoSandboxStarts(t: TestContext, command: string[], readable: string, psRuns: boolean): { file: string; args: string[]; env: NodeJS.ProcessEnv } {
  if (isSealed()) {
    if (!psRuns) breakPs(t); // hive's sandbox lets ps out.
    return { file: command[0]!, args: command.slice(1), env: { ...process.env, HIVE_SANDBOX: readable } };
  }
  const ps = psRuns ? '(allow process-exec (literal "/bin/ps") (with no-sandbox))' : ""; // Without it, ps can't start in a sandbox, as it runs as root.
  return { file: SANDBOX, args: ["-p", `(version 1)(allow default)(deny file-read* (literal "/hive-sandbox-probe"))${ps}`, ...command], env: { ...process.env } };
}
