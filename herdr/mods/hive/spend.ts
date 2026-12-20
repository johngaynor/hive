// What the settings dialog runs for the organization's API spend this month. It
// reads the Admin API key in the macOS keychain, and asks Anthropic's cost
// endpoint how much the organization of that key has spent since 00:00 UTC on the
// 1st of this month, as the Claude Console's cost page counts it, in UTC.
//
// ~/.hive/credit can have the plan's monthly API credit, in dollars, and the day
// of the month on which it arrives. With both, the spend is counted from 00:00 UTC
// on the last credit day instead, where a day past the end of a short month is
// that month's last day, and `used` is the part of the credit that it used, which
// is never more than the credit. Given `--credit <dollars>` or `--day <n>`, it
// saves that in the file first, and then goes on as it would with nothing. One
// that isn't a positive number, or a whole day from 1 to 31, it refuses: it then
// ends with 1, with `Error: ` and why, and the file is as it was.
//
// In API mode, by ~/.hive/billing, the spend is that of the API key that hive's
// agents are billed to, which ~/.hive/api-key picks by its name, and not the
// organization's. spend.ts reads that key from the keychain only to find it among
// the organization's keys, which it lists with the Admin key: the one whose
// partial_key_hint, such as sk-ant-api03-R2D...igAA, the key starts and ends with.
// It then asks the cost endpoint for that key's cost alone, with `api_key_ids[]`,
// which takes the key's id. The key itself is never sent anywhere, nor printed.
// When no key there matches, more than one does, or the picked one can't be read,
// it says why, and gives no figure: never the organization's in its place. Since
// the monthly credit is the organization's, a key's spend has no `used`. In
// Subscription mode, the spend is the organization's, as it always was.
//
// It prints, as JSON, `{ spend: null }` when there is no Admin key, in which case
// it asks Anthropic nothing, `{ spend: { cents, refreshedAt, used? } }` with the
// total in cents and when Anthropic last brought its figures up to date, or null
// when none cover the period yet, or `{ problem }` with why it has no figure. A
// key's spend has `key` too, with the key's name. Each has `credit: { dollars, day
// }` too, with null for one that isn't set, once the file has either. It always
// ends with 0, with that one line.
//
// The Admin key is only ever sent to Anthropic, in a header. Nothing that it prints
// quotes what Anthropic or the connection said, since either could hold a key.

import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { isKey, keyItem, readApiKey, readBilling } from "../../../src/agent/billing.ts";
import { hiveFolder, save } from "../../../src/files.ts";

/** The service name of the Admin key's item in the keychain. */
export const ADMIN_ITEM = "hive-anthropic-admin";

/** How long the keychain gets, and then Anthropic, in milliseconds. */
const PATIENCE = 30_000;
/** What `security` ends with when there is no such item. */
const NO_ITEM = 44;
const COST = "https://api.anthropic.com/v1/organizations/analytics/cost";
const KEYS = "https://api.anthropic.com/v1/organizations/api_keys";
/** The most keys that Anthropic lists in a page. */
const PAGE = 1000;
const REFUSED = { problem: "Anthropic refused the Admin key. Create one in the Claude Console, under Admin keys, and save it here." };
const UNREADABLE = { problem: "Anthropic's answer can't be read." };

/** The monthly credit in dollars and the day it arrives, each null when it isn't set. */
export type Credit = { dollars: number | null; day: number | null };
export type Spend = ({ spend: { cents: number; refreshedAt: string | null; used?: number } | null; key?: string } | { problem: string }) & { credit?: Credit };

/** 00:00 UTC on the 1st of the month of `now`, in UTC, as RFC 3339. */
export function monthStart(now: Date): string {
  return `${now.toISOString().slice(0, 7)}-01T00:00:00Z`;
}

/** 00:00 UTC on the last credit day by `now`, in UTC, as RFC 3339, where a day past the end of a month is its last day. With no day, the 1st of the month. */
export function periodStart(now: Date, day: number | null): string {
  if (day === null) return monthStart(now);
  const inMonth = (year: number, month: number) => Math.min(day, new Date(Date.UTC(year, month + 1, 0)).getUTCDate());
  let [year, month] = [now.getUTCFullYear(), now.getUTCMonth()];
  if (now.getUTCDate() < inMonth(year, month)) [year, month] = month === 0 ? [year - 1, 11] : [year, month - 1];
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${year}-${pad(month + 1)}-${pad(inMonth(year, month))}T00:00:00Z`;
}

/** The file with the monthly credit and its day, which the settings set. */
function creditFile(): string {
  return path.join(homedir(), ".hive", "credit");
}

const isDollars = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;
const isDay = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 31;

/** The credit as the file has it, with nulls when there is no file. It throws an Error that says why when the file can't be read. */
export function readCredit(): Credit {
  const file = creditFile();
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { dollars: null, day: null };
    throw new Error(`The monthly credit can't be read from ${file}: ${(error as Error).message}`);
  }
  let kept: { dollars?: unknown; day?: unknown } | null = null;
  try {
    kept = JSON.parse(text);
  } catch {
    // As below.
  }
  const { dollars = null, day = null } = kept ?? {};
  if (typeof kept !== "object" || kept === null || (dollars !== null && !isDollars(dollars)) || (day !== null && !isDay(day))) {
    throw new Error(`${file} can't be read as a monthly credit and its day. Set them again in the settings, or delete the file.`);
  }
  return { dollars, day } as Credit;
}

/** Keeps `text` as the credit, for `--credit`, or as its day, for `--day`, beside the other. It throws an Error that says why when it isn't a positive number of dollars or a whole day from 1 to 31, or can't be saved, and the file is then as it was. */
export function saveCredit(which: "--credit" | "--day", text: string): void {
  const typed = text.trim().replace(/^\$/, "");
  const figure = /^\d+(\.\d+)?$/.test(typed) ? Number(typed) : NaN;
  if (which === "--credit" && !isDollars(figure)) throw new Error("The monthly credit has to be a positive number of dollars, such as 200.");
  if (which === "--day" && !(/^\d+$/.test(typed) && isDay(figure))) throw new Error("The credit day has to be a whole number from 1 to 31.");
  let credit: Credit;
  try {
    credit = readCredit();
  } catch {
    credit = { dollars: null, day: null }; // What can't be read is no value to keep.
  }
  const file = creditFile();
  try {
    hiveFolder();
    save(file, `${JSON.stringify({ ...credit, [which === "--credit" ? "dollars" : "day"]: figure })}\n`);
  } catch (error) {
    throw new Error(`The monthly credit can't be saved in ${file}: ${(error as Error).message}`);
  }
}

/** The Admin key, null when there is none, or a problem. */
async function adminKey(): Promise<{ key: string | null } | { problem: string }> {
  try {
    const { stdout } = await promisify(execFile)("security", ["find-generic-password", "-s", ADMIN_ITEM, "-w"], { timeout: PATIENCE });
    const key = stdout.trim();
    if (!isKey(key)) return { problem: `What is in the keychain item ${ADMIN_ITEM} isn't a key, since it has spaces or other characters that no key has. Save the Admin key again.` };
    return { key };
  } catch (error) {
    const { code, killed, stderr } = error as { code?: string | number | null; killed?: boolean; stderr?: string };
    if (code === NO_ITEM) return { key: null };
    if (code === "ENOENT") return { problem: "hive can't read the Admin key: there is no security command, which only macOS has." };
    if (killed) return { problem: `hive can't read the Admin key: the macOS keychain gave no answer in ${PATIENCE / 1000} seconds.` };
    const said = stderr?.split("\n").map((line) => line.trim()).find(Boolean);
    return { problem: `hive can't read the Admin key: ${said ?? `security ended with ${code}`}` };
  }
}

/** The API key called `name`, which only ever gets compared with the hints that Anthropic gives, or a problem. */
async function apiKey(name: string): Promise<{ key: string } | { problem: string }> {
  const item = keyItem(name);
  const cant = `so hive can't tell what the API key ${name} has spent`;
  try {
    const { stdout } = await promisify(execFile)("security", ["find-generic-password", "-s", item, "-w"], { timeout: PATIENCE });
    const key = stdout.trim();
    if (!isKey(key)) return { problem: `What is in the keychain item ${item} isn't a key, since it has spaces or other characters that no key has, ${cant}.` };
    return { key };
  } catch (error) {
    const { code, killed } = error as { code?: string | number | null; killed?: boolean };
    if (code === NO_ITEM) return { problem: `The API key ${name} that ~/.hive/api-key picks isn't in the macOS keychain, in the item ${item}, ${cant}.` };
    if (killed) return { problem: `The macOS keychain gave no answer in ${PATIENCE / 1000} seconds for the API key ${name}, ${cant}.` };
    // What security said isn't passed on, since it may quote the key.
    return { problem: `hive can't read the API key ${name} from the keychain item ${item}, ${cant}.` };
  }
}

/** What Anthropic answered to the Admin key for `url`, read as JSON, or why there is none. `what` says what was asked for, and `beta` is the beta that it needs, if any. */
async function ask(url: string, admin: string, what: string, beta?: string): Promise<{ body: unknown } | { problem: string }> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { "x-api-key": admin, "anthropic-version": "2026-10-21", ...(beta === undefined ? {} : { "anthropic-beta": beta }) },
      signal: AbortSignal.timeout(PATIENCE),
    });
  } catch {
    return { problem: "Couldn't reach Anthropic." };
  }
  if (response.status === 401 || response.status === 403) return REFUSED;
  if (!response.ok) return { problem: `Anthropic couldn't ${what}: it answered ${response.status}.` };
  try {
    return { body: JSON.parse(await response.text()) };
  } catch {
    return UNREADABLE;
  }
}

/** Whether `key` is the one that Anthropic's `hint` stands for, such as sk-ant-api03-R2D...igAA: it starts with what is before the dots, and ends with what is after them. */
export function matches(key: string, hint: unknown): boolean {
  if (typeof hint !== "string") return false;
  const parts = hint.split("...");
  if (parts.length !== 2 || parts[0] === "" || parts[1] === "") return false;
  const [start, end] = parts as [string, string];
  return key.length >= start.length + end.length && key.startsWith(start) && key.endsWith(end);
}

/** The id at Anthropic of the API key `key`, called `name` here, found by its hint among the organization's keys, or why there is none. */
async function idOf(admin: string, key: string, name: string): Promise<{ id: string } | { problem: string }> {
  const found: string[] = [];
  let after: string | null = null;
  do {
    const asked = await ask(`${KEYS}?limit=${PAGE}${after === null ? "" : `&after_id=${encodeURIComponent(after)}`}`, admin, "list the organization's API keys");
    if ("problem" in asked) return asked;
    const { data, has_more: more, last_id: last } = (asked.body ?? {}) as { data?: unknown; has_more?: unknown; last_id?: unknown };
    if (!Array.isArray(data) || typeof more !== "boolean" || (more && typeof last !== "string")) return UNREADABLE;
    for (const one of data) {
      const { id, partial_key_hint: hint } = (one ?? {}) as { id?: unknown; partial_key_hint?: unknown };
      if (typeof id === "string" && matches(key, hint)) found.push(id);
    }
    after = more ? (last as string) : null;
  } while (after !== null);
  if (found.length === 0) return { problem: `No API key in the organization of the Admin key matches the API key ${name}, so hive can't tell what it has spent. Check that it is a key of that organization, in the Claude Console.` };
  if (found.length > 1) return { problem: `More than one API key in the organization of the Admin key matches the API key ${name} by the part of it that Anthropic shows, so hive can't tell which one it is.` };
  return { id: found[0]! };
}

/** How much the organization of `admin` has spent since `since`, or with `id`, the API key of that id alone, or why that can't be told. */
async function spendOf(admin: string, since: string, id: string | null = null): Promise<Spend> {
  const asked = await ask(`${COST}?starting_at=${encodeURIComponent(since)}${id === null ? "" : `&${encodeURIComponent("api_key_ids[]")}=${encodeURIComponent(id)}`}`, admin, "give the spend", "analytics-usage-cost-2026-08-24");
  if ("problem" in asked) return asked;
  const { data, data_refreshed_at: refreshedAt } = (asked.body ?? {}) as { data?: unknown; data_refreshed_at?: unknown };
  if (!Array.isArray(data) || (refreshedAt !== null && typeof refreshedAt !== "string")) return UNREADABLE;
  let cents = 0;
  for (const row of data) {
    const amount = (row as { cost?: { amount?: unknown } } | null)?.cost?.amount;
    const figure = typeof amount === "string" && amount.trim() !== "" ? Number(amount) : NaN;
    if (!Number.isFinite(figure)) return UNREADABLE;
    cents += figure;
  }
  return { spend: { cents, refreshedAt } };
}

/** The name of the API key whose spend is shown, in API mode, or null in Subscription mode, when the organization's is. */
function keyShown(): { name: string | null } | { problem: string } {
  try {
    return { name: readBilling() === "api" ? readApiKey() : null };
  } catch (error) {
    return { problem: (error as Error).message };
  }
}

/** What a run prints, once whatever it was given is saved. */
async function answer(): Promise<Spend> {
  let credit: Credit;
  try {
    credit = readCredit();
  } catch (error) {
    return { problem: (error as Error).message };
  }
  const told = credit.dollars === null && credit.day === null ? {} : { credit };
  const found = await adminKey();
  if ("problem" in found) return { ...found, ...told };
  if (found.key === null) return { spend: null, ...told };
  const { dollars, day } = credit;
  const both = dollars !== null && day !== null;
  const since = periodStart(new Date(), both ? day : null);
  const shown = keyShown();
  if ("problem" in shown) return { ...shown, ...told };
  if (shown.name !== null) {
    const key = await apiKey(shown.name);
    if ("problem" in key) return { ...key, ...told };
    const id = await idOf(found.key, key.key, shown.name);
    if ("problem" in id) return { ...id, ...told };
    const spent = await spendOf(found.key, since, id.id);
    return "problem" in spent ? { ...spent, ...told } : { ...spent, key: shown.name, ...told };
  }
  const spent = await spendOf(found.key, since);
  if (both && "spend" in spent && spent.spend !== null) spent.spend.used = Math.min(spent.spend.cents, dollars * 100);
  return { ...spent, ...told };
}

if (import.meta.main) {
  const [which, value] = process.argv.slice(2);
  if (which !== undefined) {
    try {
      if (which !== "--credit" && which !== "--day") throw new Error("spend.ts takes only --credit <dollars> or --day <n>.");
      saveCredit(which, value ?? "");
    } catch (error) {
      console.error(`Error: ${(error as Error).message}`);
      process.exit(1);
    }
  }
  console.log(JSON.stringify(await answer()));
}
