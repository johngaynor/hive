// Makes the AWS profile hive-rent, whose key doesn't expire: an IAM user with
// only the policy that hive needs to rent and to read the bill, and an access key
// for it, which aws itself saves on this computer. All of that is done with this
// computer's own sign-in, whichever profile is set. hive never deletes a user or a
// key at AWS, but a profile hive-rent that doesn't work gets the new key in place
// of its own. When the profile works, the user only gets the policy again, in place
// of the one that it has.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { HiveError } from "../error.ts";
import { AwsError, LIMIT, SILENT, aws, awsText } from "./aws.ts";
import { rentedInstances } from "./instances.ts";
import { saveProfile, setProfile } from "./profile.ts";

/** What the user, its policy and the profile are each called. */
const NAME = "hive-rent";

/** What hive may do at AWS, word for word as docs/rented-machines.md has it. */
const POLICY = `{
  "Version": "2012-10-17",
  "Statement": [
    {"Effect": "Allow", "Action": "ec2:DescribeInstances", "Resource": "*"},
    {"Effect": "Allow", "Action": "ec2:RunInstances", "Resource": "arn:aws:ec2:*:*:instance/*", "Condition": {"StringEquals": {"aws:RequestTag/hive-rent": "yes"}}},
    {"Effect": "Allow", "Action": "ec2:RunInstances", "Resource": ["arn:aws:ec2:*:*:launch-template/*", "arn:aws:ec2:*::image/*", "arn:aws:ec2:*:*:subnet/*", "arn:aws:ec2:*:*:network-interface/*", "arn:aws:ec2:*:*:security-group/*", "arn:aws:ec2:*:*:volume/*", "arn:aws:ec2:*:*:key-pair/*", "arn:aws:ec2:*:*:spot-instances-request/*"]},
    {"Effect": "Allow", "Action": "ec2:CreateTags", "Resource": "arn:aws:ec2:*:*:instance/*", "Condition": {"StringEquals": {"ec2:CreateAction": "RunInstances"}}},
    {"Effect": "Allow", "Action": "ec2:TerminateInstances", "Resource": "arn:aws:ec2:*:*:instance/*", "Condition": {"StringEquals": {"aws:ResourceTag/hive-rent": "yes"}}},
    {"Effect": "Allow", "Action": "iam:PassRole", "Resource": "arn:aws:iam::*:role/hive-rent"},
    {"Effect": "Allow", "Action": ["ce:GetCostAndUsage", "ce:ListCostAllocationTags"], "Resource": "*"}
  ]
}`;

/** How long things may take, in milliseconds. */
export const WAITS = {
  /** For AWS to answer the first check of the profile. */
  answers: LIMIT,
  /** Until a new key, or a policy that was put back, works at AWS. */
  works: 30_000,
  /** Between two tries with it. */
  look: 2000,
};

/**
 * Has hive ask AWS with the profile hive-rent from now on, and tells `say` each
 * line on how it goes. When that profile doesn't work, it makes the user, its
 * policy and its key first, and when it works, it gives the user its policy again
 * first. With `isSure` false it only says what it would do. It throws a HiveError when something fails, and what was made by then stays,
 * so that the next run goes on from there. A first check that gets no answer is
 * a failure too, since the profile may be fine then and would get another key.
 */
export async function makeProfile(isSure: boolean, say: (line: string) => void, waits = WAITS): Promise<void> {
  const instances = await rentedInstances(waits.answers, undefined, NAME, true).catch((error: unknown) => {
    if (error instanceof AwsError && !error.isUnanswered) return null;
    throw error;
  });
  if (instances !== null) {
    if (!isSure) return say(`The profile ${NAME} works already, so no user or key would be made. This would give the IAM user ${NAME} the policy ${NAME} again. To give it, run hive rent profile --make --yes.`);
    await givePolicy(say);
    const asks = saveProfile(NAME);
    say(`The profile ${NAME} works already, so no user or key was made.`);
    return say(asks);
  }
  const region = await ownRegion();
  const { Account, Arn } = (await aws(["sts", "get-caller-identity"], LIMIT, undefined, null)) as { Account: string; Arn: string };
  if (!isSure) return say(`This would make the IAM user ${NAME} in the AWS account ${Account}, as ${Arn}, with an access key that doesn't expire, and save the key in the profile ${NAME} on this computer, with the region ${region}. To make them, run hive rent profile --make --yes.`);

  const isNew = await makeUser();
  say(isNew ? `Made the IAM user ${NAME}.` : `The IAM user ${NAME} is there already.`);
  await givePolicy(say);
  const keys = isNew ? [] : await keysOfUser();
  if (keys.length > 0) return say(await withKeyThere(keys, region, waits));
  await makeKey(region);
  say(`Made an access key and saved it in the profile ${NAME}, with the region ${region}.`);
  const tried = await untilItWorks(waits);
  if (tried.why !== null) throw new HiveError(`${tried.why.message}\nThe user and its key were made and saved. Run hive rent profile ${NAME} in a minute.`);
  say(tried.works);
}

/** The region that aws uses with this computer's own sign-in. It throws a HiveError when there is none, and an AwsError when aws can't tell. */
async function ownRegion(): Promise<string> {
  const { AWS_REGION, AWS_DEFAULT_REGION } = process.env;
  const region = AWS_REGION || AWS_DEFAULT_REGION || (await settingOf("region"));
  if (region === "") throw new HiveError("This computer's sign-in at AWS has no region. Set the one that has your launch templates with aws configure set region <region>, and run this again.");
  return region;
}

/** What aws has for that setting, of this computer's own sign-in or with `ofProfile` of the profile hive-rent, or an empty text for none. It throws an AwsError when aws can't tell, as when there is no such profile. */
async function settingOf(setting: string, ofProfile = false): Promise<string> {
  try {
    return (await awsText(["configure", "get", setting, ...(ofProfile ? ["--profile", NAME] : [])], LIMIT, undefined, null)).trim();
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

/** Gives the user the policy, in place of the one of that name that it may have, and says so. */
async function givePolicy(say: (line: string) => void): Promise<void> {
  await making(`make the policy ${NAME}`, awsText(["iam", "put-user-policy", "--user-name", NAME, "--policy-name", NAME, "--policy-document", POLICY], LIMIT, undefined, null));
  say(`Gave it the policy ${NAME}.`);
}

const MAKE_KEY =`make the access key of ${NAME}`;

/** The IDs of the access keys that the user has. */
async function keysOfUser(): Promise<string[]> {
  const { AccessKeyMetadata } = (await making(MAKE_KEY, aws(["iam", "list-access-keys", "--user-name", NAME], LIMIT, undefined, null))) as { AccessKeyMetadata: { AccessKeyId: string }[] };
  return AccessKeyMetadata.map(({ AccessKeyId }) => AccessKeyId);
}

/** Has aws save that region in the profile. */
const saveRegion = (region: string) =>
  making(`save the region in the profile ${NAME}`, awsText(["configure", "set", "region", region, "--profile", NAME], LIMIT, undefined, null));

/** Has aws save the access key in the profile, which it names after the user in the file. The secret goes in a file that only this user can read, since any process can read the arguments of another, and the file is gone once aws has ended. */
async function saveKey(id: string, secret: string): Promise<void> {
  const what = `save the access key in the profile ${NAME}`;
  let folder: string | null = null;
  try {
    folder = mkdtempSync(path.join(tmpdir(), "hive-key-"));
    const file = path.join(folder, "key.csv");
    writeFileSync(file, `User Name,Access key ID,Secret access key\n${NAME},${id},${secret}\n`, { mode: 0o600, flag: "wx" });
    await making(what, awsText(["configure", "import", "--csv", `file://${file}`], LIMIT, undefined, null), secret); // Not as a URL is written, since aws takes the path as it is.
  } catch (error) {
    throw error instanceof HiveError ? error : new HiveError(`hive couldn't ${what}: ${(error as Error).message}.`);
  } finally {
    if (folder !== null) rmSync(folder, { recursive: true, force: true });
  }
}

/** Makes an access key for the user and has aws save it in the profile, with that region. */
async function makeKey(region: string): Promise<void> {
  const { AccessKey } = (await making(MAKE_KEY, aws(["iam", "create-access-key", "--user-name", NAME], LIMIT, undefined, null))) as { AccessKey: { AccessKeyId: string; SecretAccessKey: string } };
  await saveKey(AccessKey.AccessKeyId, AccessKey.SecretAccessKey);
  await saveRegion(region);
}

/**
 * Sets the profile for a user that has those access `keys` already, when one of
 * them is the profile's: it may work now that the policy is there, or once it
 * has that region, when it had none. Otherwise it throws a HiveError that names
 * the key to delete, since AWS doesn't give out the secret of a key again.
 */
async function withKeyThere(keys: string[], region: string, waits: typeof WAITS): Promise<string> {
  const saved = await settingOf("aws_access_key_id", true).catch((error: unknown) => {
    if (error instanceof AwsError) return ""; // There is no such profile.
    throw error;
  });
  const isSaved = keys.includes(saved);
  const id = isSaved ? saved : keys[0]!;
  const advice = `The IAM user ${NAME} has the access key ${id} already, and the profile ${NAME} on this computer doesn't work with it. Delete it with aws iam delete-access-key --user-name ${NAME} --access-key-id ${id}, and run this again.`;
  if (!isSaved) throw new HiveError(advice);
  if ((await settingOf("region", true)) === "") await saveRegion(region);
  const tried = await untilItWorks(waits, ({ code, isUnanswered }) => code !== null || isUnanswered); // With no code, aws itself can't use the profile, as when it has no secret key, and waiting changes nothing.
  if (tried.why === null) return tried.works;
  throw tried.why.isUnanswered ? tried.why : new HiveError(`${tried.why.message}\n${advice}`);
}

/** Sets the profile once AWS takes its key, and gives back what setProfile says, or `why` AWS doesn't take it within `works`, or at once when it fails in a way that `mayPass` says won't pass. The profile from before is still set then. */
async function untilItWorks({ works, look }: typeof WAITS, mayPass: (error: AwsError) => boolean = () => true): Promise<{ works: string; why: null } | { why: AwsError }> {
  const end = Date.now() + works;
  let why: AwsError | null = null;
  for (let rest = works; rest > 0; rest = end - Date.now()) {
    try {
      return { works: await setProfile(NAME, Math.min(rest, LIMIT), true), why: null };
    } catch (error) {
      if (!(error instanceof AwsError)) throw error;
      if (why === null || !error.isUnanswered) why = error; // The last try may be cut short, which says less than what AWS said before.
      if (!mayPass(error)) break;
    }
    await setTimeout(Math.max(0, Math.min(look, end - Date.now())));
  }
  return { why: why! };
}
