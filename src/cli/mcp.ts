// The hive mcp commands: what MCP servers a factory gives its workers, and the
// user's approval of each server's exact entry. And the two that Claude Code is to
// run in place of an approved server's own entry, which has no value of a secret
// in it: serve starts the program of one with a command, and headers prints the
// headers of one with a url, each with the secrets filled in. hive gives no
// session a server yet.

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import path from "node:path";
import { hasKeychain, isSecretName, readSecret } from "../agent/secrets.ts";
import { HiveError, saidBy } from "../error.ts";
import { expanded } from "../factory/expand.ts";
import { readFactory } from "../factory/factory.ts";
import { listed } from "../factory/imports.ts";
import { allow, allowed, entryOf, forget, hashOf, isAllowed } from "../factory/mcp-allowed.ts";
import type { McpEntry } from "../factory/mcp-allowed.ts";
import { filled, hostOf } from "../factory/servers.ts";
import { inOneLine } from "../plain.ts";
import { asWord } from "./out.ts";

/** The entry of each MCP server that the factory in `folder` gives a worker, with that worker's name. It throws a FactoryError when hive show would tell of anything else that is wrong than that the factory has `mcpServers` or `secrets`. Like hive show, it takes a routine's folder too, so it passes over what is wrong only in a factory that cards go through. */
function given(folder: string): { worker: string; entry: McpEntry }[] {
  const { agents } = readFactory(expanded(folder, { withServers: true }), { withServers: true });
  return Object.values(agents).flatMap(({ name: worker, mcpServers }) => Object.entries(mcpServers).map(([name, server]) => ({ worker, entry: entryOf(name, server) })));
}

/** What hive mcp says of the factory in `folder`: each MCP server of each worker, with what it runs or reaches, the secrets that it gets and whether its entry is approved. */
export function mcpText(folder: string): string {
  const all = given(folder);
  if (all.length === 0) return `${folder} gives no worker an MCP server.`;
  return all
    .map(({ worker, entry }) => {
      const { name, command, args = [], url = "", secrets } = entry;
      const lines = [
        `${asWord(name)}, for ${named([worker])}: ${isAllowed(hashOf(entry)) ? "approved" : "not approved"}`,
        command === undefined ? `  reaches ${hostOf(url) ?? "no host, since hive can't parse its url"}` : `  runs ${[command, ...args].map(asWord).join(" ")}`,
        `  gets ${secrets.length === 0 ? "no secret" : `the ${secrets.length === 1 ? "secret" : "secrets"} ${words(secrets)}`}`,
      ];
      return lines.map(asLine).join("\n");
    })
    .join("\n\n");
}

/** Records the entry of each MCP server called `name` in the factory in `folder` as approved, and gives what was approved, whole. */
export function mcpAllow(folder: string, name: string): string {
  return oneByOne(entriesCalled(folder, name), "\n\n", ({ entry, workers }) => {
    allow(entry);
    return `${asLine(`Approved ${asWord(name)}, for ${named(workers)}:`)}\n${inAscii(JSON.stringify(entry, null, 2))}`;
  });
}

/** Takes out the approval of the entry of each MCP server called `name` in the factory in `folder`, and says of each whether it had one. */
export function mcpForget(folder: string, name: string): string {
  return oneByOne(entriesCalled(folder, name), "\n", ({ hash, workers }) => asLine(`${asWord(name)}, for ${named(workers)}, ${forget(hash) ? "is no longer approved" : "wasn't approved"}.`));
}

/** The variables of hive's own environment that the program of an MCP server gets. It gets no other, such as a token or a secret of another server. */
const HANDED_ON = ["PATH", "HOME", "USER", "LANG", "TMPDIR"];

/** The signals that hive hands on to the program of an MCP server. */
const STOPS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** Runs the program of the approved MCP server whose entry has that hash, with its secrets filled in, on hive's own stdin, stdout and stderr, in an empty folder of its own. Gives back the exit code once it has ended. */
export async function mcpServe(hash: string): Promise<number> {
  const entry = approved(hash);
  const { command, args = [], env } = entry;
  const its = `the MCP server ${asWord(entry.name)}`;
  if (command === undefined) throw new HiveError(asLine(`The MCP server ${asWord(entry.name)} has a url, so there is no program to start. hive mcp headers prints its headers.`));
  const own = await withSecrets(hash, entry, env);

  // Claude Code stops a server by a signal to the process that it started, which is only this one, so the program would be left. From here to the start of the program nothing is waited for, so none comes in between.
  let program: ChildProcess | undefined;
  for (const signal of STOPS) process.on(signal, () => program?.kill(signal));
  const folder = folderFor(its);
  try {
    program = spawn(command, args, { cwd: folder, env: { ...Object.fromEntries(HANDED_ON.map((name) => [name, process.env[name]])), ...own }, stdio: "inherit" }); // Node leaves out a variable that is undefined.
    return await codeOf(program);
  } catch (error) {
    // Only its code, since what Node says of a value that no variable can have quotes the value.
    throw new HiveError(asLine(`hive can't start ${asWord(command)}, the program of ${its}: ${(error as NodeJS.ErrnoException).code}`));
  } finally {
    try {
      rmSync(folder, { recursive: true, force: true });
    } catch {
      // What the program left there can't be removed. It ended as it did all the same.
    }
  }
}

/** The headers of the approved MCP server whose entry has that hash, with its secrets filled in, as one JSON object. Each character that isn't in ASCII is there by its code, which says the same in JSON, since `say` would put a sign in the place of some. */
export async function mcpHeaders(hash: string): Promise<string> {
  const entry = approved(hash);
  if (entry.url === undefined) throw new HiveError(asLine(`The MCP server ${asWord(entry.name)} has a command, so it has no headers. hive mcp serve starts it.`));
  return inAscii(JSON.stringify(await withSecrets(hash, entry, entry.headers)));
}

/** The entry with that hash that the user has approved. It throws a HiveError when there is none. */
function approved(hash: string): McpEntry {
  const entry = allowed(hash);
  if (entry === null) throw new HiveError(asLine(`No MCP server with the hash ${asWord(hash)} is approved. hive mcp allow <factory> <server> approves one as the factory has it now.`));
  return entry;
}

/** `texts`, which are the `env` or the `headers` of the approved entry with that hash, with the value of each secret filled in. It throws a HiveError that names each secret that isn't there, and one when the entry is no longer approved once the secrets are read. */
async function withSecrets(hash: string, { name, secrets }: McpEntry, texts: Record<string, string> = {}): Promise<Record<string, string>> {
  const values = new Map<string, string>();
  const missing: string[] = [];
  for (const secret of secrets) {
    const value = await valueOf(secret); // One after the other, since macOS can ask the user about each.
    if (value === null) missing.push(`${asLine(`The MCP server ${asWord(name)} needs the secret ${asWord(secret)}, which isn't there.`)} ${await howToKeep(secret)}`);
    else values.set(secret, value);
  }
  approved(hash); // Again, since the user can have taken the approval back while the keychain was asked.
  if (missing.length > 0) throw new HiveError(missing.join("\n"));
  return Object.fromEntries(Object.entries(texts).map(([key, text]) => [key, filled(text, values)]));
}

/** The value of a secret that a factory names, or null when it isn't there. */
async function valueOf(secret: string): Promise<string | null> {
  try {
    return await readSecret(secret);
  } catch (error) {
    throw error instanceof HiveError ? new HiveError(asLine(error.message)) : error; // It has the name as it is, with any character.
  }
}

/** What the user can do about a secret that isn't there. */
async function howToKeep(secret: string): Promise<string> {
  if (!isSecretName(secret)) return "hive secret set takes no such name, so give the secret another one in the factory.";
  // Any other character is printed by its code or as a sign, and the factory can write it by a code too, so a command that the user copies from either could keep another secret.
  if (!/^[ -~]+$/.test(secret)) return "Its name has a character that isn't shown here as it is, so give the secret another one in the factory, such as one of only ASCII letters, digits and _, and run hive secret set with that.";
  const command = `hive secret set ${asWord(secret)}`;
  return (await hasKeychain(secret)) ? `Keep it with ${command}.` : `There is no macOS keychain here to keep it in, and ${command} says where else it can be.`;
}

/** Makes an empty folder for the program of a server to start in, which `its` names. */
function folderFor(its: string): string {
  try {
    return mkdtempSync(path.join(tmpdir(), "hive-mcp-"));
  } catch (error) {
    throw new HiveError(asLine(`hive can't make a folder for ${its} to start in: ${saidBy(error)}`));
  }
}

/** The exit code of the program once it has ended, or 128 and the number of the signal that ended it, as a shell has it. It throws when the program couldn't be started. */
function codeOf(program: ChildProcess): Promise<number> {
  return new Promise((resolve, reject) => {
    program.on("error", (error) => {
      if (program.pid === undefined) reject(error); // Otherwise it runs, and only a signal didn't reach it.
    });
    program.on("exit", (code, signal) => resolve(code ?? 128 + constants.signals[signal!]));
  });
}

/** What `act` says of each of `entries` as it changes its approval, one after the other, with `between` between them. When it fails at one, the HiveError starts with what it said of those before, since that stays done. */
function oneByOne<Entry>(entries: Entry[], between: string, act: (entry: Entry) => string): string {
  const said: string[] = [];
  for (const entry of entries) {
    try {
      said.push(act(entry));
    } catch (error) {
      if (said.length === 0 || !(error instanceof HiveError)) throw error;
      throw new HiveError(`${said.join(between)}\n\n${error.message}`);
    }
  }
  return said.join(between);
}

/** Each different entry of the MCP servers called `name` in the factory in `folder`, with its hash and the workers that have it. It throws a HiveError when there is none. */
function entriesCalled(folder: string, name: string): { hash: string; entry: McpEntry; workers: string[] }[] {
  const all = given(folder);
  const found = new Map<string, { hash: string; entry: McpEntry; workers: string[] }>();
  for (const { worker, entry } of all) {
    if (entry.name !== name) continue;
    const hash = hashOf(entry);
    const same = found.get(hash);
    if (same === undefined) found.set(hash, { hash, entry, workers: [worker] });
    else same.workers.push(worker);
  }
  if (found.size > 0) return [...found.values()];
  const names = [...new Set(all.map(({ entry }) => entry.name))];
  throw new HiveError(`${folder} gives no worker ${asLine(`an MCP server called ${asWord(name)}. It gives them ${names.length === 0 ? "none" : words(names)}.`)}`);
}

/** The text with each character that isn't in ASCII, and delete, by its code, as JSON can write it. Some of these don't show, turn the text after them around or look like another letter, so an entry could look like one that it isn't. Other control characters are left for `plain`. */
const inAscii = (text: string) => text.replace(/[^\0-~]/g, (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`);

/** One line with names and words from a factory in it. */
const asLine = (text: string) => inOneLine(inAscii(text));

/** Names in a sentence, each as `asWord` has it. A `\` of its own is outside its quotes, so that no text passes for the code that `inAscii` gives a character. */
const words = (names: string[]) => listed(names.map(asWord));

const named = (workers: string[]) => `the ${workers.length === 1 ? "worker" : "workers"} ${words(workers)}`;
