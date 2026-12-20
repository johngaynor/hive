// Prints how much of the usage limits of each Claude account on this computer
// is used, as JSON, for the panel to draw. Claude Code asks for them with its
// own sign-in, as it does for /usage, which takes no tokens.
//
// The first account is the one that claude is signed in to. Each folder in
// ~/.hive/accounts is a Claude Code folder that is signed in to another one.
//
// Beside the accounts, it prints how hive's agents are billed, which account
// they work on in Subscription mode, and the name of the key that they are billed
// to in API mode, never the key itself. In API mode, it also says whether the
// keychain has no item for that key, which it asks without asking for the key.

import { execFile } from "node:child_process";
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { apiKeyMissing, readAccount, readApiKey, readBilling } from "../../../src/agent/billing.ts";
import type { AgentsAccount, ApiKeyPick, Billing } from "../../../src/agent/billing.ts";

/** All that this prints. */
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
export interface Limit {
  /** In percent. */
  used: number;
  /** When it starts again from nothing, in ms since 1970, and as a person says it. */
  resetsAt: number;
  resets: string;
}

export interface Limits {
  /** When Anthropic gave these figures, in ms since 1970. With no connection, Claude Code gives the last ones it got. */
  asOf: number;
  /** Null when Claude Code gives no figure for it, such as when the subscription has no such limit now. */
  fiveHour: Limit | null;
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
  rate_limits: { five_hour?: Window | null; seven_day?: Window | null; seven_day_breakdown?: { as_of?: string } | null } | null;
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
    fiveHour: limitOf(limits.five_hour, now),
    weekly: limitOf(limits.seven_day, now),
  };
}

function limitOf(window: Window | null | undefined, now: Date): Limit | null {
  if (window == null || window.utilization === null || window.resets_at === null) return null;
  const resets = new Date(Math.round(Date.parse(window.resets_at) / 60_000) * 60_000); // It can be a moment before the hour.
  return { used: window.utilization, resetsAt: resets.getTime(), resets: clock(resets, now) };
}

/** Such as 3:40pm, with the weekday when it isn't today, and the date in place of that when it is today's weekday, a week from now. */
function clock(at: Date, now: Date): string {
  const minutes = at.getMinutes() === 0 ? "" : `:${String(at.getMinutes()).padStart(2, "0")}`;
  const time = `${at.getHours() % 12 || 12}${minutes}${at.getHours() < 12 ? "am" : "pm"}`;
  if (at.toDateString() === now.toDateString()) return time;
  const day = at.getDay() === now.getDay() ? ({ month: "short", day: "numeric" } as const) : ({ weekday: "short" } as const);
  return `${at.toLocaleDateString("en-US", day)} ${time}`;
}

/** Each account once, with all the folders that are signed in to it. */
export async function accounts(): Promise<Account[]> {
  const all = await Promise.all([read(null), ...otherFolders().map(read)]);
  const once = all.filter(({ name }, i) => name === null || all.findIndex((other) => other.name === name) === i);
  return once.map((account) => (account.name === null ? account : { ...account, folders: all.filter(({ name }) => name === account.name).flatMap(({ folders }) => folders) }));
}

function otherFolders(): string[] {
  const within = path.join(homedir(), ".hive/accounts");
  try {
    return readdirSync(within, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name }) => path.join(within, name)).sort();
  } catch {
    return []; // There are none.
  }
}

/** Asks the Claude Code that keeps its sign-in in `folder`, or in its usual one when that is null. */
async function read(folder: string | null): Promise<Account> {
  let name = folder && path.basename(folder);
  const folders = [name];
  try {
    const output = await ask(folder === null ? process.env : { ...process.env, CLAUDE_CONFIG_DIR: folder });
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
    return null; // The settings dialog says why.
  }
}

if (import.meta.main) {
  const all = await accounts();
  // They are read last, since the accounts can take a minute, and the settings dialog may have set them meanwhile.
  const billing = orNull(readBilling);
  const name = orNull(readApiKey);
  const apiKey = name === null ? null : { name, missing: billing === "api" && (await apiKeyMissing(name)) };
  const reading: Reading = { billing, account: orNull(readAccount), apiKey, accounts: all };
  console.log(JSON.stringify(reading));
}
