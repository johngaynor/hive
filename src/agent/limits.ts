// Reads how much of the usage limits of each Claude account on this computer
// is used. The panel draws it, from what herdr/mods/hive/limits.ts prints, and the
// notifier's brief has a line for each account. Claude Code asks for them with its
// own sign-in, as it does for /usage, which takes no tokens.
//
// The first account is the one that claude is signed in to. Each folder in
// ~/.hive/accounts is a Claude Code folder that is signed in to another one.
//
// Beside the accounts, usageReading gives how hive's agents are billed, which account
// they work on in Subscription mode, and the name of the key that they are billed
// to in API mode, never the key itself. In API mode, it also says whether the
// keychain has no item for that key, which it asks without asking for the key.

import { execFile } from "node:child_process";
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { apiKeyMissing, inAccount, readAccount, readApiKey, readBilling } from "./billing.ts";
import type { AgentsAccount, ApiKeyPick, Billing } from "./billing.ts";
import { clock } from "./resets.ts";
import { plain } from "../plain.ts";

/** All that usageReading gives. */
export interface Reading {
  /** Who pays for hive's agents, or null when that can't be told. */
  billing: Billing | null;
  /** The account that they work on in Subscription mode, or null when that can't be told. */
  account: AgentsAccount | null;
  /** The name of the API key that they are billed to in API mode, and whether it is missing from the keychain, which is only asked in API mode, or null when the name can't be told. */
  apiKey: ApiKeyPick | null;
  accounts: Account[];
}

export interface Account {
  /** Its email, or the name of its folder when Claude Code doesn't give one. Null when it has neither. */
  name: string | null;
  /** The name of each folder in ~/.hive/accounts that is signed in to it, and null for the sign-in of claude itself. */
  folders: (string | null)[];
  /** Null when it has none, as when it is signed out or works on an API key, and when there is a problem. */
  limits: Limits | null;
  /** Why they can't be read. */
  problem: string | null;
}

/** How much of a limit is used. */
interface Limit {
  /** In percent. */
  used: number;
  /** When it starts again from nothing, in ms since 1970, and as a person says it. */
  resetsAt: number;
  resets: string;
}

interface Limits {
  /** When Anthropic gave these figures, in ms since 1970. With no connection, Claude Code gives the last ones it got. */
  asOf: number;
  /** Null when Claude Code gives no figure for it. */
  weekly: Limit | null;
}

/** One of Claude Code's answers, to the request that has its id. */
interface Answer {
  type: string;
  response: { subtype: string; request_id: string; error?: string; response?: unknown };
}

/** What hive reads of each. */
interface Who {
  account?: { email?: string };
}
interface Usage {
  rate_limits_available: boolean;
  rate_limits: { seven_day?: Window | null; seven_day_breakdown?: { as_of?: string } | null } | null;
}

interface Window {
  utilization: number | null;
  resets_at: string | null;
}

/** What to ask, by the id of the request. Without skip_behaviors, it also reads through all your sessions to say what used the most. */
const ASK = {
  who: { subtype: "initialize" },
  limits: { subtype: "get_usage", skip_behaviors: true },
};

/** No settings, tools or connectors, since all it does is answer. */
const ARGS = ["--print", "--input-format=stream-json", "--output-format=stream-json", "--verbose", "--no-session-persistence", "--setting-sources=", "--strict-mcp-config", "--tools="];

/** Claude Code's answer to one request, in all that it printed. */
function answerTo(id: keyof typeof ASK, output: string): Answer["response"] | undefined {
  const answers = output.split("\n").filter((line) => line.includes('"control_response"')).map((line) => (JSON.parse(line) as Answer).response);
  return answers.find(({ request_id }) => request_id === id);
}

/** The email of the account, or null when it is signed out or works on an API key. */
export function emailIn(output: string): string | null {
  return (answerTo("who", output)?.response as Who | undefined)?.account?.email ?? null;
}

/** The limits of the account. Gives null when it has none, as when it is signed out or works on an API key. */
export function limitsIn(output: string, now = new Date()): Limits | null {
  const answer = answerTo("limits", output);
  if (answer === undefined) throw new Error("Claude Code didn't say how much is used");
  if (answer.subtype !== "success") throw new Error(`Claude Code can't say how much is used: ${answer.error ?? "it gave no reason"}`);
  const response = answer.response as Usage;
  if (!response.rate_limits_available) return null;
  const limits = response.rate_limits;
  if (limits === null) throw new Error("Claude Code couldn't get how much is used");
  const asOf = limits.seven_day_breakdown?.as_of;
  return {
    asOf: asOf === undefined ? now.getTime() : Date.parse(asOf),
    weekly: limitOf(limits.seven_day, now),
  };
}

function limitOf(window: Window | null | undefined, now: Date): Limit | null {
  if (window == null || window.utilization === null || window.resets_at === null) return null;
  const resets = new Date(Math.round(Date.parse(window.resets_at) / 60_000) * 60_000); // It can be a moment before the hour.
  return { used: window.utilization, resetsAt: resets.getTime(), resets: clock(resets, now) };
}

/** Each account once, with all the folders that are signed in to it. Its name and problem are safe to show, on one line each, and its folders are as they are, since the settings pick one by its name. */
export async function accounts(): Promise<Account[]> {
  const all = await Promise.all([read(null), ...otherFolders().map(read)]);
  const once = all.filter(({ name }, i) => name === null || all.findIndex((other) => other.name === name) === i);
  const whole = once.map((account) => (account.name === null ? account : { ...account, folders: all.filter(({ name }) => name === account.name).flatMap(({ folders }) => folders) }));
  return whole.map((account) => ({ ...account, name: account.name && oneLine(account.name), problem: account.problem && oneLine(account.problem) }));
}

/** The text on one line, with a sign in place of each control character, since others wrote it and the bar and the notifier's brief have a line for each account. */
function oneLine(text: string): string {
  return plain(text).replace(/\s*\n\s*/g, " ");
}

function otherFolders(): string[] {
  const within = path.join(homedir(), ".hive/accounts");
  try {
    return readdirSync(within, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name }) => path.join(within, name)).sort();
  } catch {
    return []; // There are none.
  }
}

/** Asks the Claude Code that keeps its sign-in in `folder`, or, when that is null, where claude itself does, also when this runs in a chat on an account. */
async function read(folder: string | null): Promise<Account> {
  let name = folder && path.basename(folder);
  const folders = [name];
  try {
    const output = await ask(inAccount(process.env, folder));
    name = emailIn(output) ?? name;
    return { name, folders, limits: limitsIn(output), problem: null };
  } catch (error) {
    return { name, folders, limits: null, problem: (error as Error).message };
  }
}

async function ask(env: NodeJS.ProcessEnv): Promise<string> {
  const asking = promisify(execFile)("claude", ARGS, { env, timeout: 60_000 });
  asking.child.stdin!.on("error", () => {}); // It may end without reading this. How it ended says why.
  asking.child.stdin!.end(Object.entries(ASK).map(([request_id, request]) => `${JSON.stringify({ type: "control_request", request_id, request })}\n`).join(""));
  const { stdout } = await asking.catch((error: NodeJS.ErrnoException & { stderr?: string }) => {
    if (error.code === "ENOENT") throw new Error("claude isn't installed, or isn't on your PATH");
    throw new Error(`Claude Code can't say how much is used: ${error.stderr?.trim().split("\n")[0] || "it gave no reason"}`);
  });
  return stdout;
}

/** What `read` gives of hive's agents, or null when that can't be told, which is no reason for the accounts not to show. */
function orNull<T>(read: () => T): T | null {
  try {
    return read();
  } catch {
    return null; // The settings say why.
  }
}

/** The accounts with their limits, and how hive's agents are billed, for the panel to draw. */
export async function usageReading(): Promise<Reading> {
  const all = await accounts();
  // They are read last, since the accounts can take a minute, and the settings may have set them meanwhile.
  const billing = orNull(readBilling);
  const name = orNull(readApiKey);
  const apiKey = name === null ? null : { name, missing: billing === "api" && (await apiKeyMissing(name)) };
  return { billing, account: orNull(readAccount), apiKey, accounts: all };
}
