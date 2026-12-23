// Asks AWS with the aws command, by the sign-in that this computer has. hive
// names no profile, key or region, so aws goes by its own settings and by the
// environment that hive runs in.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { HiveError, saidBy } from "../error.ts";

/** How long aws has to answer when no other limit is given, in milliseconds. */
export const LIMIT = 30_000;

/** That aws failed or gave no answer. Its message is for a command that only asks AWS something. */
export class AwsError extends HiveError {
  /** What aws said, in one line with no full stop, or that it gave no answer. */
  readonly said: string;
  /** The code with which AWS refused, such as InsufficientInstanceCapacity, or null when aws names none, as when there is no sign-in. */
  readonly code: string | null;
  /** Whether aws was stopped, at the limit or before, so that AWS may have done what it was asked. */
  readonly isUnanswered: boolean;

  constructor(said: string, isUnanswered: boolean) {
    super(`hive can't reach AWS with this computer's sign-in: ${said}. Sign in, such as with aws sso login or aws configure, and run this again.`);
    this.said = said;
    this.code = /An error occurred \(([^\s)]+)\)/.exec(said)?.[1] ?? null;
    this.isUnanswered = isUnanswered;
  }
}

/** That this computer has no aws command. */
export class NoAws extends HiveError {
  constructor() {
    super("hive rents machines with the aws command, and there is none here. Install the AWS CLI and sign in.");
  }
}

/** That aws did what it was asked, but its answer isn't JSON. */
export class UnreadableAnswer extends HiveError {}

/** Runs aws with these arguments, without blocking this process, and gives back the JSON that it answers with. It throws a NoAws when there is no aws, an AwsError when aws fails, gives no answer within `limit` or is ended by `stop`, and an UnreadableAnswer when its answer isn't JSON. */
export async function aws(args: string[], limit = LIMIT, stop?: AbortSignal): Promise<unknown> {
  let said: string;
  try {
    // An empty AWS_PAGER is no pager. Version 1 of aws refuses --no-cli-pager.
    const env = { ...process.env, AWS_PAGER: "" };
    said = (await promisify(execFile)("aws", [...args, "--output", "json"], { env, timeout: limit, killSignal: "SIGKILL", maxBuffer: Infinity, ...(stop === undefined ? {} : { signal: stop }) })).stdout;
  } catch (error) {
    const { code, killed } = error as { code?: unknown; killed?: boolean };
    if (code === "ABORT_ERR") throw new AwsError("aws was stopped before it answered", true);
    if (code === "ENOENT") throw new NoAws();
    if (killed === true) throw new AwsError(`aws gave no answer in ${limit / 1000} seconds`, true);
    throw new AwsError(saidBy(error).replace(/\s+/g, " ").replace(/\.$/, ""), false);
  }
  try {
    return JSON.parse(said);
  } catch {
    throw new UnreadableAnswer("hive can't read what aws answered, since it isn't JSON.");
  }
}
