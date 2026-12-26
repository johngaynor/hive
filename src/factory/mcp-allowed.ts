// Which MCP servers the user has approved, each by its exact entry, as
// docs/mcp-servers.md says. An approval is a file in ~/.hive/mcp-allowed, which no
// agent's command in the sandbox can read or write. It is named by the hash of the
// entry and holds the entry, with the names of its secrets and never a value. It
// names no worker and no factory, so it holds for the same entry anywhere.

import { createHash } from "node:crypto";
import { unlinkSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { HiveError, saidBy } from "../error.ts";
import { hiveFolder, read, save } from "../files.ts";
import { secretsGiven } from "./servers.ts";
import type { McpServer } from "./servers.ts";

/** The folder in ~/.hive that the approvals are in. */
const ALLOWED = "mcp-allowed";

/** All that an approval is of: a server's name, the keys that the factory writes for it, and the names of the secrets that it is given, sorted. */
export interface McpEntry extends McpServer {
  name: string;
  secrets: string[];
}

/** The entry of the server called `name`, with its keys in the order that a person is shown them. A key that the factory doesn't write isn't there. */
export function entryOf(name: string, server: McpServer): McpEntry {
  const { command, args, url, env, headers } = server;
  return {
    name,
    ...(command === undefined ? {} : { command }),
    ...(args === undefined ? {} : { args }),
    ...(url === undefined ? {} : { url }),
    ...(env === undefined ? {} : { env }),
    ...(headers === undefined ? {} : { headers }),
    secrets: secretsGiven(server).sort(),
  };
}

/** The hash that an approval of `entry` goes by: the SHA-256 of the entry's one text. */
export function hashOf(entry: McpEntry): string {
  return sha256(textOf(entry));
}

/** Whether the user has approved the entry with that hash. It looks only at whether the file of the approval is there, while `allowed` also checks what is in it. Throws a HiveError when that can't be read. */
export function isAllowed(hash: string): boolean {
  return approvalOf(hash) !== null;
}

/** The entry with that hash that the user has approved, or null when there is none, as for a text that is no hash. Throws a HiveError when that can't be read, or isn't what the hash is of, as after a change by hand. */
export function allowed(hash: string): McpEntry | null {
  if (!/^[0-9a-f]{64}$/.test(hash)) return null; // So that no other text leads to a file.
  const text = approvalOf(hash);
  if (text === null) return null;
  if (sha256(text) !== hash) throw new HiveError(`${fileOf(hash)} isn't what was approved, since its text doesn't have the hash that it is named by. Approve the server again with hive mcp allow <factory> <server>.`);
  return JSON.parse(text) as McpEntry;
}

/** Records that the user has approved `entry`. Throws a HiveError when that can't be written. */
export function allow(entry: McpEntry): void {
  const file = fileOf(hashOf(entry));
  try {
    hiveFolder(ALLOWED);
    save(file, textOf(entry));
  } catch (error) {
    throw new HiveError(`hive can't approve an MCP server, since it can't write ${file}: ${saidBy(error)}`);
  }
}

/** Takes the approval of the entry with that hash out, and says whether there was one. Throws a HiveError when it can't be removed. */
export function forget(hash: string): boolean {
  const file = fileOf(hash);
  try {
    unlinkSync(file);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw new HiveError(`hive can't take back the approval of an MCP server, since it can't remove ${file}: ${saidBy(error)}`);
  }
}

function fileOf(hash: string): string {
  return path.join(homedir(), ".hive", ALLOWED, `${hash}.json`);
}

/** The text of the approval of the entry with that hash, or null when there is none. Throws a HiveError when that can't be read. */
function approvalOf(hash: string): string | null {
  const file = fileOf(hash);
  try {
    return read(file);
  } catch (error) {
    throw new HiveError(`hive can't tell whether an MCP server is approved, since it can't read ${file}: ${saidBy(error)}`);
  }
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** The one text of `value`, which is what JSON can hold: its JSON with no white space and the keys of each mapping sorted, so that the order in which a factory writes them makes no other entry. */
function textOf(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(textOf).join(",")}]`;
  if (typeof value !== "object" || value === null) return JSON.stringify(value);
  return `{${Object.entries(value).sort(([one], [other]) => (one < other ? -1 : 1)).map(([key, held]) => `${JSON.stringify(key)}:${textOf(held)}`).join(",")}}`;
}
