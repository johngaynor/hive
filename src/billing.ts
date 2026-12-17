// Who pays for hive's agents: the Claude subscription that Claude Code is signed
// in to, or an Anthropic API key. A file on this computer says which, and the key
// is in the macOS keychain. Only an agent ever gets the key, and no message holds
// it.

import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { HiveError } from "./error.ts";

/** The service name of the key's item in the keychain. */
const ITEM = "hive-anthropic";

/** How long the keychain gets to answer, in milliseconds, since it may ask the human first. */
const PATIENCE = 30_000;

/** The key that an agent which starts now is billed to, or null when that is the subscription. It throws a HiveError when it can't tell, or there is no such key, since the human is never to pay in the way they didn't choose. `stop` ends the wait for the keychain. */
export async function keyToBill(stop?: AbortSignal): Promise<string | null> {
  if (!isApi()) return null;
  // Whatever goes wrong, there is no key to be had there, such as with no such item, or on a computer that isn't a Mac.
  const asked = promisify(execFile)("security", ["find-generic-password", "-s", ITEM, "-w"], { timeout: PATIENCE, signal: stop });
  const key = await asked.then(({ stdout }) => stdout.trim(), () => "");
  if (/^[\x21-\x7e]+$/.test(key)) return key;
  const why = key === "" ? `hive found no key in the macOS keychain, in the item ${ITEM}` : `what is in the keychain item ${ITEM} isn't a key, since it has spaces or other characters that no key has`;
  throw new HiveError(`${billingFile()} says api, and ${why}. Create a key in the Claude Console, and put it there with this, which asks for it:\n  security add-generic-password -U -s ${ITEM} -a "$USER" -w`);
}

/** The file in which the user can say who pays. */
function billingFile(): string {
  return path.join(homedir(), ".hive", "billing");
}

/** Whether that file says api. With no file, it is the subscription. */
function isApi(): boolean {
  const file = billingFile();
  const choices = "Put api there to bill hive's agents to an Anthropic API key, or subscription to bill them to your Claude subscription.";
  let mode: string;
  try {
    mode = readFileSync(file, "utf8").trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw new HiveError(`Who pays for hive's agents can't be read from ${file}: ${(error as Error).message}. ${choices}`);
  }
  // What it says isn't passed on, since someone may have put the key itself there.
  if (mode !== "api" && mode !== "subscription") throw new HiveError(`${file} has neither api nor subscription in it, so hive can't tell who pays for its agents. ${choices}`);
  return mode === "api";
}
