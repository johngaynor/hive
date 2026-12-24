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

/** The entry of each MCP server that the factory in `folder` gives a worker, with that worker's name. It throws a FactoryError when anything else is wrong with the factory than that it has `mcpServers` or `secrets`. */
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
        `${name}, for the worker ${worker}: ${isAllowed(hashOf(entry)) ? "approved" : "not approved"}`,
        command === undefined ? `  reaches ${hostOf(url)}` : `  runs ${[command, ...args].map(asWord).join(" ")}`,
        `  gets ${secrets.length === 0 ? "no secret" : `the ${secrets.length === 1 ? "secret" : "secrets"} ${listed(secrets)}`}`,
      ];
      return lines.map(inOneLine).join("\n");
    })
    .join("\n\n");
}

/** Records the entry of each MCP server called `name` in the factory in `folder` as approved, and gives what was approved, whole. */
export function mcpAllow(folder: string, name: string): string {
  const entries = entriesCalled(folder, name);
  for (const { entry } of entries) allow(entry);
  return entries.map(({ entry, workers }) => `${inOneLine(`Approved ${name}, for ${named(workers)}:`)}\n${whole(entry)}`).join("\n\n");
}

/** Takes out the approval of the entry of each MCP server called `name` in the factory in `folder`, and says of each whether it had one. */
export function mcpForget(folder: string, name: string): string {
  return entriesCalled(folder, name)
    .map(({ hash, workers }) => inOneLine(`${name}, for ${named(workers)}, ${forget(hash) ? "is no longer approved" : "wasn't approved"}.`))
    .join("\n");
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
  throw new HiveError(`${folder} gives no worker an MCP server called ${name}. ${inOneLine(`It gives them ${names.length === 0 ? "none" : listed(names)}.`)}`);
}

/** The entry as JSON, with the control and format characters that JSON leaves as they are, such as one that turns the text after it around, by their codes too. A terminal would hide them or act on them, and `plain` has one sign for several. */
const whole = (entry: McpEntry) =>
  JSON.stringify(entry, null, 2).replace(/[\u007f-\u009f\u2028\u2029\p{Cf}]/gu, (character) => character.split("").map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`).join(""));

const named = (workers: string[]) => `the ${workers.length === 1 ? "worker" : "workers"} ${listed(workers)}`;

/** A word of what a server runs, in quotes when a shell would take it for more or for less than the one word that it is. */
const asWord = (word: string) => (/^[\w@%+=:,./-]+$/.test(word) ? word : quoted(word));
