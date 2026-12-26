// Asks AWS with the aws command, with the profile that ~/.hive/dispatcher/aws-profile
// names, which hive rent profile writes, or else by the sign-in that this computer
// has. hive names no key or region, and with no such file no profile either, so aws
// goes by its own settings and by the environment that hive runs in.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { HiveError, saidBy } from "../error.ts";
import { read } from "../files.ts";
import { asArgument } from "./off.ts";
import { dispatcherFile } from "./reach.ts";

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
  /** Whether a SIGINT ended aws, as a Ctrl-C does, which reaches aws too and can end it before hive has heard its own. */
  readonly isInterrupted: boolean;

  /** `profile` is the one that aws was given, or null when hive named none. */
  constructor(said: string, isUnanswered: boolean, profile: string | null, isInterrupted = false) {
    super(
      profile === null
        ? `hive can't reach AWS with this computer's sign-in: ${said}. Sign in, such as with aws sso login or aws configure, and run this again.`
        : `hive can't reach AWS with the profile ${profile}: ${said}. Check it with aws configure list --profile ${asArgument(profile)}, and run this again.`,
    );
    this.said = said;
    this.code = /An error occurred \(([^\s)]+)\)/.exec(said)?.[1] ?? null;
    this.isUnanswered = isUnanswered;
    this.isInterrupted = isInterrupted;
  }
}

/** That this computer has no aws command. */
export class NoAws extends HiveError {
  constructor() {
    super("hive rents machines with the aws command, and there is none here. Install the AWS CLI and sign in.");
  }
}

/** That the file with the profile that the user set can't be read, so that aws wasn't run. */
export class UnreadableProfile extends HiveError {
  constructor(file: string, why: string) {
    super(`The AWS profile that hive rents with can't be read from ${file}: ${why}.`);
  }
}

/** That aws did what it was asked, but its answer isn't JSON. */
export class UnreadableAnswer extends HiveError {}

/** Whether an AWS profile can have that name, as hive takes one: it isn't empty, and has no space and no control character. */
export const isProfileName = (name: string) => /^[^\s\p{Cc}]+$/u.test(name);

/** The profile that the user set, as the file has it now, or null when there is no file or what it has can't be the name of one. It throws an UnreadableProfile when the file can't be read, since the other sign-in isn't the one that the user chose. */
export function profileSet(): string | null {
  const file = dispatcherFile("aws-profile");
  let text: string | null;
  try {
    text = read(file);
  } catch (error) {
    throw new UnreadableProfile(file, (error as Error).message);
  }
  const name = text?.replace(/\n$/, "") ?? "";
  return isProfileName(name) ? name : null;
}

/** What tells whether the profile is still the same: its name, null when none is set, or why the file can't be read, which no profile can be called, since it has spaces. */
export function profileMark(): string | null {
  try {
    return profileSet();
  } catch (error) {
    return (error as Error).message;
  }
}

/** What an AwsError has as said when aws failed with nothing on stderr. */
export const SILENT = "aws failed and said nothing";

/** What an access key in the environment is made of, which aws takes before the key of the profile in AWS_PROFILE. */
const NO_KEY = { AWS_ACCESS_KEY_ID: undefined, AWS_SECRET_ACCESS_KEY: undefined, AWS_SESSION_TOKEN: undefined, AWS_SECURITY_TOKEN: undefined };

/** Runs aws with just these arguments and that `profile`, which is the one that the user set unless another is given, or this computer's own sign-in for null, without blocking this process, and gives back the text that it prints. With `isAlone`, aws gets no access key that the environment has, so that it goes by the profile's own. It throws a NoAws when there is no aws, an AwsError when aws fails, gives no answer within `limit` or is ended by `stop`, and an UnreadableProfile when the profile that was set can't be read. No error has the arguments, since one can be a secret, unless aws itself said them. */
export async function awsText(args: string[], limit = LIMIT, stop?: AbortSignal, profile = profileSet(), isAlone = false): Promise<string> {
  try {
    // An empty AWS_PAGER is no pager. Version 1 of aws refuses --no-cli-pager.
    const env = { ...process.env, ...(isAlone ? NO_KEY : {}), AWS_PAGER: "", ...(profile === null ? {} : { AWS_PROFILE: profile }) };
    return (await promisify(execFile)("aws", args, { env, timeout: limit, killSignal: "SIGKILL", maxBuffer: Infinity, ...(stop === undefined ? {} : { signal: stop }) })).stdout;
  } catch (error) {
    const { code, killed, signal } = error as { code?: unknown; killed?: boolean; signal?: unknown };
    if (code === "ABORT_ERR") throw new AwsError("aws was stopped before it answered", true, profile);
    if (code === "ENOENT") throw new NoAws();
    if (killed === true) throw new AwsError(`aws gave no answer in ${limit / 1000} seconds`, true, profile);
    const said = saidBy(error);
    const isInterrupted = signal === "SIGINT" || code === 130; // A program that catches the SIGINT itself exits with 130, and Node then names no signal.
    throw new AwsError(said.startsWith("Command failed: ") ? SILENT : said.replace(/\s+/g, " ").replace(/\.$/, ""), false, profile, isInterrupted); // Node's own words for it, which have the arguments.
  }
}

/** Runs aws as awsText does, and gives back the JSON that it answers with. It throws as awsText does, and an UnreadableAnswer when its answer isn't JSON. */
export async function aws(args: string[], limit = LIMIT, stop?: AbortSignal, profile = profileSet(), isAlone = false): Promise<unknown> {
  const said = await awsText([...args, "--output", "json"], limit, stop, profile, isAlone);
  try {
    return JSON.parse(said);
  } catch {
    throw new UnreadableAnswer("hive can't read what aws answered, since it isn't JSON.");
  }
}
