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
// It prints, as JSON, `{ spend: null }` when there is no Admin key, in which case
// it asks Anthropic nothing, `{ spend: { cents, refreshedAt, used? } }` with the
// total in cents and when Anthropic last brought its figures up to date, or null
// when none cover the period yet, or `{ problem }` with why it has no figure. Each
// has `credit: { dollars, day }` too, with null for one that isn't set, once the
// file has either. It always ends with 0, with that one line.
//
// The key is only ever sent to Anthropic, in a header. Nothing that it prints
// quotes what Anthropic or the connection said, since either could hold the key.

import { execFile } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { isKey } from "../../../src/billing.ts";
import { save } from "../../../src/store.ts";

/** The service name of the Admin key's item in the keychain. */
export const ADMIN_ITEM = "hive-anthropic-admin";

/** How long the keychain gets, and then Anthropic, in milliseconds. */
const PATIENCE = 30_000;
/** What `security` ends with when there is no such item. */
const NO_ITEM = 44;
const COST = "https://api.anthropic.com/v1/organizations/analytics/cost";

/** The monthly credit in dollars and the day it arrives, each null when it isn't set. */
export type Credit = { dollars: number | null; day: number | null };
export type Spend = ({ spend: { cents: number; refreshedAt: string | null; used?: number } | null } | { problem: string }) & { credit?: Credit };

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
    mkdirSync(path.dirname(file), { recursive: true });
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

/** How much the organization of `key` has spent since `since`, or why that can't be told. */
async function spendOf(key: string, since: string): Promise<Spend> {
  let response: Response;
  try {
    response = await fetch(`${COST}?starting_at=${encodeURIComponent(since)}`, {
      headers: { "x-api-key": key, "anthropic-version": "2026-10-21", "anthropic-beta": "analytics-usage-cost-2026-08-24" },
      signal: AbortSignal.timeout(PATIENCE),
    });
  } catch {
    return { problem: "Couldn't reach Anthropic." };
  }
  if (response.status === 401 || response.status === 403) return { problem: "Anthropic refused the Admin key. Create one in the Claude Console, under Admin keys, and save it here." };
  if (!response.ok) return { problem: `Anthropic couldn't give the spend: it answered ${response.status}.` };
  const unreadable = { problem: "Anthropic's answer can't be read." };
  let body: unknown;
  try {
    body = JSON.parse(await response.text());
  } catch {
    return unreadable;
  }
  const { data, data_refreshed_at: refreshedAt } = (body ?? {}) as { data?: unknown; data_refreshed_at?: unknown };
  if (!Array.isArray(data) || (refreshedAt !== null && typeof refreshedAt !== "string")) return unreadable;
  let cents = 0;
  for (const row of data) {
    const amount = (row as { cost?: { amount?: unknown } } | null)?.cost?.amount;
    const figure = typeof amount === "string" && amount.trim() !== "" ? Number(amount) : NaN;
    if (!Number.isFinite(figure)) return unreadable;
    cents += figure;
  }
  return { spend: { cents, refreshedAt } };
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
  const spent = await spendOf(found.key, periodStart(new Date(), both ? day : null));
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
