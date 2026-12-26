// The secrets for agents, such as the token of an MCP server. Each has a name,
// and its value is in the macOS keychain, in the item hive-secret/<name>, or in
// the variable HIVE_SECRET_<name> of hive's own environment, which goes before
// the item. Only hive mcp serve and hive mcp headers hand a value on, for an MCP
// server that the user has approved. src/agent/claude.ts reads the values of a
// session's servers too, and takes them out of what Claude Code prints.
// src/agent/keys.ts takes the variables out of what an agent and the tests get.
//
// No message holds a value.

import { HiveError } from "../error.ts";
import { asWord } from "../plain.ts";
import { NO_SECURITY, keep, longestOf, readValue, remove, standingOf } from "./keychain.ts";
import type { Standing } from "./keychain.ts";
import { SECRET_PREFIX } from "./keys.ts";

/** The keychain item of the secret called `name`. */
export const secretItem = (name: string) => `hive-secret/${name}`;

/** The variable that goes before that item. */
export const secretVariable = (name: string) => `${SECRET_PREFIX}${name}`;

/** Whether `name` can be that of a secret that hive keeps. `secretName` in schemas/ofs-0.2.0/common.schema.json takes any text that isn't blank. hive also refuses a `=`, which no variable's name can have, and a line break, which would end the command that adds the item. And it refuses a NUL character and half of a surrogate pair, neither of which an argument can have: a variable is looked up by what comes before the first, and with another character in the place of the second, so it would be that of another secret. */
export const isSecretName = (name: string) => /\S/.test(name) && !/[=\r\n\0\p{Surrogate}]/u.test(name);

/** Throws a HiveError when `name` can't be that of a secret. */
export function checkSecretName(name: string): void {
  // What was given isn't passed on, since it may be the value.
  if (!isSecretName(name)) throw new HiveError("That can't be the name of a secret: a name has at least one character that isn't a space, and no = or line break.");
}

/** What the variable of the secret `name` has, or "" when it isn't set or blank. */
function inEnvironment(name: string): string {
  return process.env[secretVariable(name)]?.trim() ?? "";
}

/** Whether the variable of the secret `name` is set, to more than spaces. */
export const isInEnvironment = (name: string) => inEnvironment(name) !== "";

/** The value of the secret `name`, or null when it is in neither place, as one that hive takes no such name for. It throws a HiveError when the keychain can't tell, such as when it is locked. */
export async function readSecret(name: string): Promise<string | null> {
  if (!isSecretName(name)) return null; // A factory can write any name, and the lookup of this one could find another secret.
  return inEnvironment(name) || (await inKeychain(name)) || null;
}

/** Each value that the secret `name` has, that of its variable first and then that of the keychain, or only one when they are the same. An MCP server in a session gets that of the keychain, since the session has no such variable, and one that the user starts by hand that of the variable. There is none when it is in neither place, as for one that hive takes no such name for. It throws a HiveError when the keychain can't tell, also with the variable set, and when `stop` ends the wait for it. */
export async function everyValue(name: string, stop?: AbortSignal): Promise<string[]> {
  if (!isSecretName(name)) return [];
  const values = [inEnvironment(name), await inKeychain(name, stop)];
  return [...new Set(values)].filter((value) => value !== "");
}

/** What the keychain has as the secret `name`, or "" when it has none or a blank one, or there is no keychain. It throws a HiveError when the keychain can't tell, and when `stop` ends the wait for it. */
async function inKeychain(name: string, stop?: AbortSignal): Promise<string> {
  const read = await readValue(secretItem(name), stop);
  if ("value" in read) return read.value ?? "";
  if (read.problem === NO_SECURITY) return "";
  throw new HiveError(`hive can't read the secret ${name}: ${read.problem}`);
}

/** Where a secret is, or which places there are when it is in none. */
export type Place = "environment" | "keychain" | "nowhere" | "nowhere, with no keychain";

/** Where the secret `name` is, which reads no value from the keychain. It throws a HiveError when the keychain can't tell. */
export async function placeOf(name: string): Promise<Place> {
  if (isInEnvironment(name)) return "environment";
  const standing = await inKeychainOnly(name);
  if (standing === null) return "nowhere, with no keychain";
  if ("problem" in standing) throw new HiveError(`hive can't tell whether ${name} is there: ${standing.problem}`);
  return standing.set ? "keychain" : "nowhere";
}

/** Whether the keychain has the secret `name`, whatever its variable has, or why it can't tell. It is null when there is no keychain. The keychain has none that hive takes no such name for. This reads no value, so a blank one counts as there. */
export async function inKeychainOnly(name: string): Promise<Standing | null> {
  // No secret has an empty name. So for a name that hive doesn't take, and that `security` may not either, this asks only whether there is a keychain.
  const standing = await standingOf(secretItem(isSecretName(name) ? name : ""));
  return "problem" in standing && standing.problem === NO_SECURITY ? null : standing;
}

/** Whether there is a keychain here to put a secret in. A locked one is there too. */
export async function hasKeychain(name: string): Promise<boolean> {
  const standing = await standingOf(secretItem(name));
  return "set" in standing || standing.problem !== NO_SECURITY;
}

/** Whether every character of `name` is shown as it is. Any other is printed by its code or as a sign, and the factory can write it by a code too, so a command that the user copies from either could keep another secret. */
const isShownAsItIs = (name: string) => /^[ -~]+$/.test(name);

/** Whether howToKeep says to give the secret `name` another name in the factory. */
export const needsOtherName = (name: string) => !isSecretName(name) || !isShownAsItIs(name);

/** What the user can do about the secret `name` of a factory when it isn't there, as a sentence. */
export async function howToKeep(name: string): Promise<string> {
  if (!isSecretName(name)) return "hive secret set takes no such name, so give the secret another one in the factory.";
  if (!isShownAsItIs(name)) return "Its name has a character that isn't shown here as it is, so give the secret another one in the factory, such as one of only ASCII letters, digits and _, and run hive secret set with that.";
  const command = `hive secret set ${asWord(name)}`;
  return (await hasKeychain(name)) ? `Keep it with ${command}.` : `There is no macOS keychain here to keep it in, and ${command} says where else it can be.`;
}

/** Puts `given`, but for the space around it, in the keychain as the value of the secret `name`, in place of one that is there. It throws a HiveError when that is no value that can be kept, and then the keychain is as it was, or when the keychain doesn't take it. */
export async function keepSecret(name: string, given: string): Promise<void> {
  const item = secretItem(name);
  const value = given.trim();
  if (value === "") throw new HiveError("There is no value, so nothing is kept.");
  // `security` prints a value with anything else in it as hex, so it couldn't be read back.
  if (!/^[\x20-\x7e]+$/.test(value)) throw new HiveError(`${name} isn't kept, since its value has more than one line, or a character other than ASCII letters, digits, signs and spaces.`);
  const longest = longestOf(item);
  if (longest === 0) throw new HiveError(`${name} isn't kept, since a name that long leaves no room for a value in the keychain's command.`);
  if (value.length > longest) throw new HiveError(`${name} isn't kept, since its value is longer than the ${longest} characters that the keychain's command takes.`);
  const why = await keep(item, value);
  if (why !== null) throw new HiveError(`${name} isn't kept, since the macOS keychain ${why}. Check that the keychain is unlocked, and set it again.`);
}

/** Takes the secret `name` out of the keychain, under every account. Gives back whether it was there, or null when there is no keychain. It throws a HiveError when the keychain fails. */
export async function removeSecret(name: string): Promise<boolean | null> {
  const removed = await remove(secretItem(name));
  if ("set" in removed) return removed.set;
  if (removed.problem === NO_SECURITY) return null;
  throw new HiveError(`${name} can't be taken out of the keychain: ${removed.problem}`);
}
