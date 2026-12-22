// Asks AWS with the aws command, by the sign-in that this computer has. hive
// names no profile, key or region, so aws goes by its own settings and by the
// environment that hive runs in.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { HiveError, saidBy } from "../error.ts";

/** How long aws has to answer, in milliseconds. */
const LIMIT = 30_000;

/** Runs aws with these arguments, without blocking this process, and gives back the JSON that it answers with. It throws a HiveError when there is no aws, when aws fails or gives no answer within `limit`, and when its answer isn't JSON. */
export async function aws(args: string[], limit = LIMIT): Promise<unknown> {
  let said: string;
  try {
    // An empty AWS_PAGER is no pager. Version 1 of aws refuses --no-cli-pager.
    const env = { ...process.env, AWS_PAGER: "" };
    said = (await promisify(execFile)("aws", [...args, "--output", "json"], { env, timeout: limit, killSignal: "SIGKILL", maxBuffer: Infinity })).stdout;
  } catch (error) {
    const { code, killed } = error as { code?: unknown; killed?: boolean };
    if (code === "ENOENT") throw new HiveError("hive rents machines with the aws command, and there is none here. Install the AWS CLI and sign in.");
    const why = killed === true ? `aws gave no answer in ${limit / 1000} seconds` : saidBy(error).replace(/\s+/g, " ").replace(/\.$/, "");
    throw new HiveError(`hive can't reach AWS with this computer's sign-in: ${why}. Sign in, such as with aws sso login or aws configure, and run this again.`);
  }
  try {
    return JSON.parse(said);
  } catch {
    throw new HiveError("hive can't read what aws answered, since it isn't JSON.");
  }
}
