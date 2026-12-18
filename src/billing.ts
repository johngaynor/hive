// Who pays for hive's agents: a Claude subscription, or an Anthropic API key. A
// file on this computer says which, and the key is in the macOS keychain. The
// Herdr panel can set both. Only an agent is ever given the key that is there,
// and no message holds it.
//
// The subscription is that of the account that Claude Code is signed in to, unless
// a second file, which the panel can set too, names another one.

import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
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

/** What an agent is billed to: a key, or a subscription when that is null. */
export interface Payer {
  key: string | null;
  /** The Claude Code folder that is signed in to the account that the user chose. Null when they chose none, or a key pays. */
  folder: string | null;
}

/** What an agent that starts now is billed to. It throws a HiveError when it can't tell, or there is no such key or folder, since the human is never to pay in a way they didn't choose. `stop` ends the wait for the keychain. */
export async function whoPays(stop?: AbortSignal): Promise<Payer> {
  if (readBilling() === "subscription") return { key: null, folder: accountFolder() };
  return { key: await keyToBill(stop), folder: null };
}

async function keyToBill(stop?: AbortSignal): Promise<string> {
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

/** The account that hive's agents work on when a subscription pays. */
export interface AgentsAccount {
  /** The name of its folder in `~/.hive/accounts`, or null for the account that Claude Code is signed in to. */
  folder: string | null;
  /** The command that signs in to it when that folder is missing, and else null. */
  signIn: string | null;
}

/** The file in which the user can name that account, by hand or in the settings of the Herdr panel. */
function accountFile(): string {
  return path.join(homedir(), ".hive", "account");
}

/** The folder of the account called `name`. It stays as it is, with no link in it followed, since Claude Code can keep a sign-in by the path that it was given. */
function folderOf(name: string): string {
  return path.join(homedir(), ".hive", "accounts", name);
}

/** Whether `name` can only be that of a folder right in `~/.hive/accounts`. */
function isFolderName(name: string): boolean {
  return name !== "" && name !== "." && name !== ".." && !/[/\x00-\x1f\x7f]/.test(name);
}

/** The folder of the account that `~/.hive/account` names, or null when there is no such file, or nothing in it. It throws a HiveError when it can't tell, or there is no such folder. */
function accountFolder(): string | null {
  const { folder: name, signIn } = readAccount();
  if (name === null) return null;
  const folder = folderOf(name);
  if (signIn !== null) throw new HiveError(`${accountFile()} names an account that has no folder here, ${shownAccount(folder)}. Name another one there, or sign in to it with:\n  ${signIn}`);
  return folder;
}

/** The account that `~/.hive/account` names, also when its folder is missing. With no such file, or nothing in it, it is the one that Claude Code is signed in to. It throws a HiveError when it can't tell. */
export function readAccount(): AgentsAccount {
  const file = accountFile();
  const choices = "Put the name of a folder in ~/.hive/accounts there to run hive's agents on the account that it is signed in to, or remove the file to run them on the one that claude is signed in to.";
  let name: string;
  try {
    name = readFileSync(file, "utf8").trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { folder: null, signIn: null };
    throw new HiveError(`Which account hive's agents run on can't be read from ${file}: ${(error as Error).message}. ${choices}`);
  }
  if (name === "") return { folder: null, signIn: null };
  // What it says isn't passed on, as with the billing.
  if (!isFolderName(name)) throw new HiveError(`${file} has something other than the name of a folder in it, so hive can't tell which account its agents run on. ${choices}`);
  const folder = folderOf(name);
  return { folder: name, signIn: isFolder(folder) ? null : signIn(folder) };
}

/** Has that file name the account of the folder called `name`, or takes the file away when that is null, from the next agent that starts. It throws a HiveError when it can't be saved or there is no such folder, and the file is then as it was. */
export function saveAccount(name: string | null): void {
  const file = accountFile();
  if (name !== null) {
    // The file is read with the space around the name taken off.
    if (!isFolderName(name) || name !== name.trim()) throw new HiveError(`${JSON.stringify(name)} can't be the agents' account, since hive can't read it back as the name of a folder in ~/.hive/accounts.`);
    const folder = folderOf(name);
    if (!isFolder(folder)) throw new HiveError(`The agents' account isn't changed, since ${shownAccount(folder)} isn't there. Sign in to it with:\n  ${signIn(folder)}`);
  }
  try {
    if (name === null) return rmSync(file, { force: true });
    mkdirSync(path.dirname(file), { recursive: true });
    save(file, `${name}\n`);
  } catch (error) {
    throw new HiveError(`Which account hive's agents run on can't be saved in ${file}: ${(error as Error).message}`);
  }
}

function isFolder(folder: string): boolean {
  try {
    return statSync(folder).isDirectory();
  } catch {
    return false;
  }
}

/** The folder of an account as a person writes it, and as a shell takes it. */
export function shownAccount(folder: string): string {
  const name = path.basename(folder);
  return `~/.hive/accounts/${/^[\w.-]+$/.test(name) ? name : `'${name.replaceAll("'", "'\\''")}'`}`;
}

/** The command that signs in to an account in its folder. */
export function signIn(folder: string): string {
  return `CLAUDE_CONFIG_DIR=${shownAccount(folder)} claude auth login`;
}
