// The hive mcp commands: what MCP servers a factory gives its workers, and the
// user's approval of each server's exact entry. hive starts none of them yet.

import { HiveError } from "../error.ts";
import { expanded } from "../factory/expand.ts";
import { readFactory } from "../factory/factory.ts";
import { listed } from "../factory/imports.ts";
import { allow, entryOf, forget, hashOf, isAllowed } from "../factory/mcp-allowed.ts";
import type { McpEntry } from "../factory/mcp-allowed.ts";
import { hostOf } from "../factory/servers.ts";
import { inOneLine, quoted } from "../plain.ts";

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

/** A name, or a word of what a server runs, in quotes when a shell would take it for more or for less than the one word that it is. A `\` of its own is outside the quotes then, so that no text passes for the code that `inAscii` gives a character. */
const asWord = (word: string) => (/^[\w@%+=:,./-]+$/.test(word) ? word : quoted(word));

/** Names in a sentence, each as `asWord` has it. */
const words = (names: string[]) => listed(names.map(asWord));

const named = (workers: string[]) => `the ${workers.length === 1 ? "worker" : "workers"} ${words(workers)}`;
