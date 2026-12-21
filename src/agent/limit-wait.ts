// Notes, in a file inside git's own folder, that a card's session waits for a
// Claude usage limit to reset, which limit and until when, for the watch and the
// Herdr panel to show. It goes when the session goes on, or ends.

import { rmSync, statSync } from "node:fs";
import { read, save } from "../files.ts";
import { fileOf } from "../git/git.ts";
import { isGoing, thisProcess } from "../lock.ts";
import { clock } from "./resets.ts";

/** A reset to the nearest minute, as the Usage section rounds it, since Claude can give it a moment before the hour. */
const toMinute = (at: number): Date => new Date(Math.round(at / 60_000) * 60_000);

const LIMIT_WAIT = "hive-limit-wait.txt";

/** A wait for a usage limit: which limit, such as `weekly`, and when it resets. */
export interface LimitWait {
  limit: string;
  resets: Date;
}

/** What a session's `api_retry` event says of a usage limit, from Claude Code v2.1.348. */
export interface UsageLimit {
  /** In Unix seconds. */
  resets_at?: unknown;
  rate_limit_type?: unknown;
}

/** The wait that an `api_retry` event's `usage_limit` tells of, or null when it tells of none, as an ordinary retry doesn't. */
export function limitWaitOf(usage: UsageLimit | null | undefined): LimitWait | null {
  if (typeof usage !== "object" || usage === null || typeof usage.resets_at !== "number" || !Number.isFinite(usage.resets_at)) return null;
  return { limit: limitName(usage.rate_limit_type), resets: toMinute(usage.resets_at * 1000) };
}

/** What a limit is called, from its rate_limit_type. */
function limitName(type: unknown): string {
  if (type === "five_hour") return "5-hour";
  if (type === "seven_day") return "weekly";
  return "usage";
}

/** Such as `the weekly limit, until Mon 6am`. */
export function limitWaitText({ limit, resets }: LimitWait, now = new Date()): string {
  return `the ${limit} limit, until ${clock(resets, now)}`;
}

/** Notes that this process's session in `checkout` waits for `wait`. */
export function noteLimitWait(checkout: string, { limit, resets }: LimitWait): void {
  save(fileOf(checkout, LIMIT_WAIT), `${thisProcess()}\n${limit}\n${resets.getTime()}`);
}

/** Takes away the note of noteLimitWait, once the session waits no more. */
export function clearLimitWait(checkout: string): void {
  rmSync(fileOf(checkout, LIMIT_WAIT), { force: true });
}

/** The wait of the session in `checkout`, and since when, or null when no hive that is still going waits. */
export function readLimitWait(checkout: string): (LimitWait & { since: Date }) | null {
  const file = fileOf(checkout, LIMIT_WAIT);
  const text = read(file);
  if (text === null) return null;
  const [by = "", limit = "", at = ""] = text.split("\n");
  const resets = Number(at);
  const since = statSync(file, { throwIfNoEntry: false })?.mtime;
  if (since === undefined || limit === "" || at === "" || !Number.isFinite(resets) || !isGoing(by)) return null;
  return { limit, resets: new Date(resets), since };
}
