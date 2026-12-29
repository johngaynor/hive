// Sets the AWS profile that hive asks AWS with, for a user whose own sign-in at
// AWS ends after some hours, says which one holds, and removes it. aws.ts reads
// it, each time that it runs aws.

import { rmSync } from "node:fs";
import { HiveError } from "../error.ts";
import { hiveFolder, save } from "../files.ts";
import { isProfileName, profileSet } from "./aws.ts";
import { rentedInstances } from "./instances.ts";
import { dispatcherFile } from "./reach.ts";

/** Says with what hive asks AWS: the profile of that name, or this computer's own sign-in for null. */
const asksWith = (name: string | null) => `hive asks AWS with ${name === null ? "this computer's own sign-in" : `the profile ${name}`}.`;

/** Says with what hive asks AWS now, and asks it nothing. It throws an UnreadableProfile when the file can't be read. */
export const profileText = (): string => asksWith(profileSet());

/** Has hive ask AWS with the profile of that name from now on, once AWS has said with it which machines are rented, and says so. AWS has `limit` milliseconds for that, and with `isAlone` is asked with no access key that the environment has. It throws a HiveError, with the profile from before still set, when none can have that name, as rentedInstances does, and when the file can't be saved. */
export async function setProfile(name: string, limit?: number, isAlone = false): Promise<string> {
  if (!isProfileName(name)) throw new HiveError("An AWS profile's name has no spaces.");
  await rentedInstances(limit, undefined, name, isAlone);
  return saveProfile(name);
}

/** Has hive ask AWS with the profile of that name from now on, which is one that AWS has answered with, and says so. It throws a HiveError when the file can't be saved. */
export function saveProfile(name: string): string {
  const file = dispatcherFile("aws-profile");
  try {
    hiveFolder("dispatcher");
    save(file, `${name}\n`);
  } catch (error) {
    throw new HiveError(`The AWS profile can't be saved to ${file}: ${(error as Error).message}`);
  }
  return asksWith(name);
}

/** Has hive ask AWS with this computer's own sign-in from now on, also when no profile was set, and says so. It asks AWS nothing, and doesn't read the file, so it also removes one that can't be read. It throws a HiveError when the file can't be removed, such as a folder in its place. */
export function removeProfile(): string {
  const file = dispatcherFile("aws-profile");
  try {
    rmSync(file, { force: true });
  } catch (error) {
    throw new HiveError(`The AWS profile can't be removed from ${file}: ${(error as Error).message}`);
  }
  return asksWith(null);
}
