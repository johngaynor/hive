// Who pays for hive's agents: the Claude subscription that Claude Code is signed
// in to, or an Anthropic API key. A file on this computer says which, and the key
// is in the macOS keychain. The Herdr panel can set both. Only an agent is ever
// given the key that is there, and no message holds it.

import { execFile } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { HiveError } from "./error.ts";
import { save } from "./store.ts";

/** Who pays, as the file says it. */
export type Billing = "api" | "subscription";

/** The service name of the key's item in the keychain. */
export const ANTHROPIC_ITEM = "hive-anthropic";

/** How long the keychain gets to answer, in milliseconds, since it may ask the human first. */
const PATIENCE = 30_000;

/** The key that an agent which starts now is billed to, or null when that is the subscription. It throws a HiveError when it can't tell, or there is no such key, since the human is never to pay in the way they didn't choose. `stop` ends the wait for the keychain. */
export async function keyToBill(stop?: AbortSignal): Promise<string | null> {
  if (readBilling() === "subscription") return null;
  // Whatever goes wrong, there is no key to be had there, such as with no such item, or on a computer that isn't a Mac.
  const asked = promisify(execFile)("security", ["find-generic-password", "-s", ANTHROPIC_ITEM, "-w"], { timeout: PATIENCE, signal: stop });
  const key = await asked.then(({ stdout }) => stdout.trim(), () => "");
  if (isKey(key)) return key;
  const why = key === "" ? `hive found no key in the macOS keychain, in the item ${ANTHROPIC_ITEM}` : `what is in the keychain item ${ANTHROPIC_ITEM} isn't a key, since it has spaces or other characters that no key has`;
  throw new HiveError(`${billingFile()} says api, and ${why}. Create a key in the Claude Console, and save it in the Claude section of Herdr's settings, or put it there with this, which asks for it:\n  security add-generic-password -U -s ${ANTHROPIC_ITEM} -a "$USER" -w`);
}

/** Whether `text` has only characters that a key can have, and at least one. */
export function isKey(text: string): boolean {
  return /^[\x21-\x7e]+$/.test(text);
}

/** The file in which the user can say who pays, by hand or in the settings of the Herdr panel. */
function billingFile(): string {
  return path.join(homedir(), ".hive", "billing");
}

/** Who pays, by that file. With no file, it is the subscription. It throws a HiveError when it can't tell. */
export function readBilling(): Billing {
  const file = billingFile();
  const choices = "Put api there to bill hive's agents to an Anthropic API key, or subscription to bill them to your Claude subscription.";
  let mode: string;
  try {
    mode = readFileSync(file, "utf8").trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "subscription";
    throw new HiveError(`Who pays for hive's agents can't be read from ${file}: ${(error as Error).message}. ${choices}`);
  }
  // What it says isn't passed on, since someone may have put the key itself there.
  if (!isBilling(mode)) throw new HiveError(`${file} has neither api nor subscription in it, so hive can't tell who pays for its agents. ${choices}`);
  return mode;
}

/** Has that file say who pays, from the next agent that starts. It throws a HiveError when it can't be saved, and the file is then as it was. */
export function saveBilling(mode: Billing): void {
  const file = billingFile();
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    save(file, `${mode}\n`);
  } catch (error) {
    throw new HiveError(`Who pays for hive's agents can't be saved in ${file}: ${(error as Error).message}`);
  }
}

export function isBilling(mode: string): mode is Billing {
  return mode === "api" || mode === "subscription";
}
