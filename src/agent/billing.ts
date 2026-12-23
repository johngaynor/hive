// Who pays for hive's agents: a Claude subscription, or an Anthropic API key. A
// file on this computer says which, and the key is in the macOS keychain. The
// Herdr panel can set both. Only an agent is ever given the key that is there,
// and no message holds it.
//
// The subscription is that of the account that Claude Code is signed in to, unless
// a second file, which the panel can set too, names another one. A chat in Herdr
// goes by that file too, but is never given the key.
//
// The keychain can hold several keys, each under a name. The one in the item
// hive-anthropic is called default, and pays unless a third file, ~/.hive/api-key,
// names another, whose key is in the item hive-anthropic/<name>.

import { execFile } from "node:child_process";
import { readFileSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { HiveError } from "../error.ts";
import { hiveFolder, save } from "../files.ts";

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

/** The folder of the account that a chat in Herdr which starts now runs on, or null when it stays on the sign-in that claude itself has: when the user chose no account, or in API mode, since a chat never gets the key, which the keychain isn't asked for. It throws a HiveError when it can't tell, or there is no such folder. */
export function chatFolder(): string | null {
  return readBilling() === "subscription" ? accountFolder() : null;
}

async function keyToBill(stop?: AbortSignal): Promise<string> {
  const name = readApiKey();
  const item = keyItem(name);
  // Whatever goes wrong, there is no key to be had there, such as with no such item, or on a computer that isn't a Mac.
  const asked = promisify(execFile)("security", ["find-generic-password", "-s", item, "-w"], { timeout: PATIENCE, signal: stop });
  const key = await asked.then(({ stdout }) => stdout.trim(), () => "");
  if (isKey(key)) return key;
  const why = key === "" ? `hive found no key in the macOS keychain, in the item ${item}` : `what is in the keychain item ${item} isn't a key, since it has spaces or other characters that no key has`;
  const add = `security add-generic-password -U -s ${item} -a "$USER" -w`;
  if (name === DEFAULT_KEY) throw new HiveError(`${billingFile()} says api, and ${why}. Create a key in the Claude Console, and save it in the Claude section of Herdr's settings, or put it there with this, which asks for it:\n  ${add}`);
  // A name can be passed on, since one is too short to be a key.
  throw new HiveError(`${billingFile()} says api, and ${apiKeyFile()} picks the key ${name}, but ${why}. Pick another key there, or create one in the Claude Console and put it there with this, which asks for it:\n  ${add}`);
}

/** The name of the key in the item ANTHROPIC_ITEM, which pays when no other is picked. */
export const DEFAULT_KEY = "default";

/** The keychain item of the API key called `name`. */
export function keyItem(name: string): string {
  return name === DEFAULT_KEY ? ANTHROPIC_ITEM : `${ANTHROPIC_ITEM}/${name}`;
}

/** The file in which the user can pick the API key that pays, by its name. */
function apiKeyFile(): string {
  return path.join(homedir(), ".hive", "api-key");
}

/** Whether `name` can be that of an API key: letters, digits, `.`, `_` and `-`, up to 64 of them, which is shorter than any key. */
export function isKeyName(name: string): boolean {
  return /^[A-Za-z0-9._-]{1,64}$/.test(name);
}

/** The name of the API key that `~/.hive/api-key` picks. With no such file, or nothing in it, it is DEFAULT_KEY. It throws a HiveError when it can't tell. */
export function readApiKey(): string {
  const file = apiKeyFile();
  const choices = `Put the name of a key there, whose key is in the keychain item ${ANTHROPIC_ITEM}/<name>, or remove the file to bill hive's agents to the key in ${ANTHROPIC_ITEM}.`;
  let name: string;
  try {
    name = readFileSync(file, "utf8").trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return DEFAULT_KEY;
    throw new HiveError(`Which API key hive's agents are billed to can't be read from ${file}: ${(error as Error).message}. ${choices}`);
  }
  if (name === "") return DEFAULT_KEY;
  // What it says isn't passed on, since someone may have put the key itself there.
  if (!isKeyName(name)) throw new HiveError(`${file} has something other than the name of a key in it, so hive can't tell which API key its agents are billed to. ${choices}`);
  return name;
}

/** Has `~/.hive/api-key` pick the API key called `name`, from the next agent that starts. It throws a HiveError when `name` can't be one, or the file can't be saved, and the file is then as it was. */
export function saveApiKey(name: string): void {
  const file = apiKeyFile();
  // What it was given isn't passed on, since it may be a key.
  if (!isKeyName(name)) throw new HiveError(`The API key isn't changed, since what was given can't be the name of one: a name has only letters, digits, ., _ and -, up to 64 of them.`);
  try {
    hiveFolder();
    save(file, `${name}\n`);
  } catch (error) {
    throw new HiveError(`Which API key hive's agents are billed to can't be saved in ${file}: ${(error as Error).message}`);
  }
}

/** The API key that `~/.hive/api-key` picks, by its name, and whether the keychain has no item for it. */
export interface ApiKeyPick {
  name: string;
  missing: boolean;
}

/** What `security` ends with when there is no such item. */
const NO_ITEM = 44;

/** Whether the keychain has no item for the API key called `name`. It asks only for the item, never for its key. When it can't tell, it says no, since an agent that starts then says why. */
export async function apiKeyMissing(name: string, stop?: AbortSignal): Promise<boolean> {
  try {
    await promisify(execFile)("security", ["find-generic-password", "-s", keyItem(name)], { timeout: PATIENCE, signal: stop });
    return false;
  } catch (error) {
    return (error as { code?: unknown }).code === NO_ITEM;
  }
}

/** The API key that `~/.hive/api-key` picks, and whether it is missing. It throws a HiveError when the file can't tell. */
export async function readApiKeyPick(): Promise<ApiKeyPick> {
  const name = readApiKey();
  return { name, missing: await apiKeyMissing(name) };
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
    hiveFolder();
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

/** Whether `folder` is that of an account, right in `~/.hive/accounts`. A `CLAUDE_CONFIG_DIR` that is one comes from a chat on that account, or another session there, and not from the user's own settings. */
function isAccountFolder(folder: string): boolean {
  return path.dirname(path.resolve(folder)) === path.dirname(folderOf("any"));
}

/** What hands the user's own `CLAUDE_CONFIG_DIR` on beside an account's folder, which takes its place. `claudeWith` in `herdr/mods/hive/chats.js` sets it for a chat, and inAccount for an agent. */
const OWN_FOLDER = "HIVE_OWN_CLAUDE_CONFIG_DIR";

/** The user's own `CLAUDE_CONFIG_DIR` by `env`, also in a chat or an agent's session on an account, or undefined when they have none. */
export function ownClaudeFolder(env: NodeJS.ProcessEnv): string | undefined {
  return [env.CLAUDE_CONFIG_DIR, env[OWN_FOLDER]].find((folder) => folder !== undefined && !isAccountFolder(folder));
}

/** `env` with Claude Code in the account's folder `folder`, and the user's own `CLAUDE_CONFIG_DIR`, if any, handed on beside it. When `folder` is null, it is in the user's own, or in its usual one when they have none, also when `env` is that of a chat on an account. */
export function inAccount(env: NodeJS.ProcessEnv, folder: string | null): NodeJS.ProcessEnv {
  const own = ownClaudeFolder(env);
  const moved = { ...env };
  delete moved.CLAUDE_CONFIG_DIR;
  delete moved[OWN_FOLDER];
  if (folder !== null) moved.CLAUDE_CONFIG_DIR = folder;
  if (own !== undefined) moved[folder === null ? "CLAUDE_CONFIG_DIR" : OWN_FOLDER] = own;
  return moved;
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
    hiveFolder();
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
