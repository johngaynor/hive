// Makes the AWS profile hive-rent, whose key doesn't expire: an IAM user with
// only the policy that hive needs to rent, and an access key for it, which aws
// itself saves on this computer. All of that is done with this computer's own
// sign-in, whichever profile is set. hive never deletes a user or a key.

import { setTimeout } from "node:timers/promises";
import { HiveError } from "../error.ts";
import { AwsError, LIMIT, SILENT, aws, awsText } from "./aws.ts";
import { setProfile } from "./profile.ts";

/** What the user, its policy and the profile are each called. */
const NAME = "hive-rent";

/** What hive may do at AWS, word for word as docs/rented-machines.md has it. */
const POLICY = `{
  "Version": "2012-10-17",
  "Statement": [
    {"Effect": "Allow", "Action": ["ec2:DescribeInstances", "ec2:RunInstances", "ec2:CreateTags", "ec2:TerminateInstances"], "Resource": "*"},
    {"Effect": "Allow", "Action": "iam:PassRole", "Resource": "arn:aws:iam::*:role/hive-rent"}
  ]
}`;

/** How long things may take, in milliseconds. */
export const WAITS = {
  /** Until a new key works at AWS. */
  works: 30_000,
  /** Between two tries with it. */
  look: 2000,
};

/**
 * Has hive ask AWS with the profile hive-rent from now on, and tells `say` each
 * line on how it goes. When AWS doesn't answer with that profile yet, it makes
 * the user, its policy and its key first, or with `isSure` false only says what
 * it would make. It throws a HiveError when something fails, and what was made
 * by then stays, so that the next run goes on from there.
 */
export async function makeProfile(isSure: boolean, say: (line: string) => void, waits = WAITS): Promise<void> {
  const works = await setProfile(NAME).catch((error: unknown) => {
    if (error instanceof AwsError) return null;
    throw error;
  });
  if (works !== null) {
    say(`The profile ${NAME} works already, so nothing was made.`);
    return say(works);
  }
  const region = await ownRegion();
  const { Account, Arn } = (await aws(["sts", "get-caller-identity"], LIMIT, undefined, null)) as { Account: string; Arn: string };
  if (!isSure) return say(`This would make the IAM user ${NAME} in the AWS account ${Account}, as ${Arn}, with an access key that doesn't expire, and save the key in the profile ${NAME} on this computer, with the region ${region}. To make them, run hive rent profile --make --yes.`);

  const isNew = await makeUser();
  say(isNew ? `Made the IAM user ${NAME}.` : `The IAM user ${NAME} is there already.`);
  await making(`make the policy ${NAME}`, awsText(["iam", "put-user-policy", "--user-name", NAME, "--policy-name", NAME, "--policy-document", POLICY], LIMIT, undefined, null));
  say(`Gave it the policy ${NAME}.`);
  await makeKey(isNew, region);
  say(`Made an access key and saved it in the profile ${NAME}, with the region ${region}.`);
  say(await onceItWorks(waits));
}

/** The region that aws uses with this computer's own sign-in. It throws a HiveError when there is none, and an AwsError when aws can't tell. */
async function ownRegion(): Promise<string> {
  const { AWS_REGION, AWS_DEFAULT_REGION } = process.env;
  const region = AWS_REGION || AWS_DEFAULT_REGION || (await regionOfAws());
  if (region === "") throw new HiveError("This computer's sign-in at AWS has no region. Set the one that has your launch templates with aws configure set region <region>, and run this again.");
  return region;
}

/** The region in the settings of aws, or an empty text for none. */
async function regionOfAws(): Promise<string> {
  try {
    return (await awsText(["configure", "get", "region"], LIMIT, undefined, null)).trim();
  } catch (error) {
    if (error instanceof AwsError && error.said === SILENT) return ""; // So aws ends for a setting that isn't there.
    throw error;
  }
}

/** Waits for what aws does to `what`, such as "make the policy hive-rent", and throws a HiveError with what aws said when it fails. `secret` is left out of that. */
async function making<T>(what: string, done: Promise<T>, secret?: string): Promise<T> {
  try {
    return await done;
  } catch (error) {
    if (!(error instanceof AwsError)) throw error;
    const said = secret === undefined ? error.said : error.said.replaceAll(secret, "<the secret key>");
    throw new HiveError(`hive couldn't ${what}: ${said}.`);
  }
}

/** Makes the IAM user, and gives back whether it wasn't there yet. */
async function makeUser(): Promise<boolean> {
  try {
    await awsText(["iam", "create-user", "--user-name", NAME], LIMIT, undefined, null);
    return true;
  } catch (error) {
    if (error instanceof AwsError && error.code === "EntityAlreadyExists") return false;
    return making(`make the IAM user ${NAME}`, Promise.reject(error));
  }
}

/** Makes an access key for the user and has aws save it in the profile, with that region. It throws a HiveError when a user that isn't new has a key, since AWS doesn't give out its secret again. */
async function makeKey(isNew: boolean, region: string): Promise<void> {
  const what = `make the access key of ${NAME}`;
  if (!isNew) {
    const { AccessKeyMetadata } = (await making(what, aws(["iam", "list-access-keys", "--user-name", NAME], LIMIT, undefined, null))) as { AccessKeyMetadata: { AccessKeyId: string }[] };
    const id = AccessKeyMetadata[0]?.AccessKeyId;
    if (id !== undefined) throw new HiveError(`The IAM user ${NAME} has the access key ${id} already, and the profile ${NAME} on this computer doesn't work with it. Delete it with aws iam delete-access-key --user-name ${NAME} --access-key-id ${id}, and run this again.`);
  }
  const { AccessKey } = (await making(what, aws(["iam", "create-access-key", "--user-name", NAME], LIMIT, undefined, null))) as { AccessKey: { AccessKeyId: string; SecretAccessKey: string } };
  const { AccessKeyId, SecretAccessKey } = AccessKey;
  for (const [setting, value] of [["aws_access_key_id", AccessKeyId], ["aws_secret_access_key", SecretAccessKey], ["region", region]] as const) {
    await making(`save the access key in the profile ${NAME}`, awsText(["configure", "set", setting, value, "--profile", NAME], LIMIT, undefined, null), SecretAccessKey);
  }
}

/** Sets the profile once AWS takes its new key, and says so as setProfile does. It throws a HiveError, with the profile from before still set, when AWS doesn't take it within `works`. */
async function onceItWorks({ works, look }: typeof WAITS): Promise<string> {
  const end = Date.now() + works;
  let why: AwsError | null = null;
  for (let rest = works; rest > 0; rest = end - Date.now()) {
    try {
      return await setProfile(NAME, Math.min(rest, LIMIT));
    } catch (error) {
      if (!(error instanceof AwsError)) throw error;
      if (why === null || !error.isUnanswered) why = error; // The last try may be cut short, which says less than what AWS said before.
    }
    await setTimeout(Math.max(0, Math.min(look, end - Date.now())));
  }
  throw new HiveError(`${why!.message}\nThe user and its key were made and saved. Run hive rent profile ${NAME} in a minute.`);
}
