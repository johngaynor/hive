// Sets the AWS profile that hive asks AWS with, for a user whose own sign-in at
// AWS ends after some hours. aws.ts reads it, each time that it runs aws.

import { HiveError } from "../error.ts";
import { hiveFolder, save } from "../files.ts";
import { isProfileName } from "./aws.ts";
import { rentedInstances } from "./instances.ts";
import { dispatcherFile } from "./reach.ts";

/** Has hive ask AWS with the profile of that name from now on, once AWS has said with it which machines are rented, and says so. It throws a HiveError, with the profile from before still set, when none can have that name, as rentedInstances does, and when the file can't be saved. */
export async function setProfile(name: string): Promise<string> {
  if (!isProfileName(name)) throw new HiveError("An AWS profile's name has no spaces.");
  await rentedInstances(undefined, undefined, name);
  const file = dispatcherFile("aws-profile");
  try {
    hiveFolder("dispatcher");
    save(file, `${name}\n`);
  } catch (error) {
    throw new HiveError(`The AWS profile can't be saved to ${file}: ${(error as Error).message}`);
  }
  return `hive asks AWS with the profile ${name}.`;
}
