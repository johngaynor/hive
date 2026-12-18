// What the settings dialog runs for the organization's API spend this month. It
// reads the Admin API key in the macOS keychain, and asks Anthropic's cost
// endpoint how much the organization of that key has spent since 00:00 UTC on the
// 1st of this month, as the Claude Console's cost page counts it, in UTC.
//
// It prints, as JSON, `{ spend: null }` when there is no Admin key, in which case
// it asks Anthropic nothing, `{ spend: { cents, refreshedAt } }` with the total in
// cents and when Anthropic last brought its figures up to date, or null when none
// cover the month yet, or `{ problem }` with why it has no figure. It always ends
// with 0, with that one line.
//
// The key is only ever sent to Anthropic, in a header. Nothing that it prints
// quotes what Anthropic or the connection said, since either could hold the key.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isKey } from "../../../src/billing.ts";

/** The service name of the Admin key's item in the keychain. */
export const ADMIN_ITEM = "hive-anthropic-admin";

/** How long the keychain gets, and then Anthropic, in milliseconds. */
const PATIENCE = 30_000;
/** What `security` ends with when there is no such item. */
const NO_ITEM = 44;
const COST = "https://api.anthropic.com/v1/organizations/analytics/cost";

export type Spend = { spend: { cents: number; refreshedAt: string | null } | null } | { problem: string };

/** 00:00 UTC on the 1st of the month of `now`, in UTC, as RFC 3339. */
export function monthStart(now: Date): string {
  return `${now.toISOString().slice(0, 7)}-01T00:00:00Z`;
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

/** How much the organization of `key` has spent this month, or why that can't be told. */
async function spendOf(key: string, now: Date): Promise<Spend> {
  let response: Response;
  try {
    response = await fetch(`${COST}?starting_at=${encodeURIComponent(monthStart(now))}`, {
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

if (import.meta.main) {
  const found = await adminKey();
  const answer: Spend = "problem" in found ? found : found.key === null ? { spend: null } : await spendOf(found.key, new Date());
  console.log(JSON.stringify(answer));
}
