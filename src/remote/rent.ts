// What the tool get_rent_usage of hive remote gives: the figures of hive rent usage
// and of hive machine price. They are hive's own, by its files and the dispatcher of
// this computer, and AWS is never asked. Each field is picked by itself here too.

import { HiveError } from "../error.ts";
import { rentedNow } from "../runner/prices.ts";
import { beforeAt, levelsAt, usageAt } from "../runner/rent-usage.ts";
import type { Sums } from "../runner/rent-usage.ts";
import { endedStretches } from "../runner/rented.ts";
import { ToolFailed, hiding, ownTokens, reason, shown } from "./texts.ts";
import type { Hidden } from "./texts.ts";

/** What the machines did in a period, in hours and in dollars, each to 2 places after the point. */
interface Figures {
  up_hours: number;
  run_hours: number;
  cost: number;
  idle_cost: number;
}

/** What the tool gives. */
interface RentUsage {
  /** Null when nothing was counted in the last 30 days. */
  periods: Record<"today" | "7_days" | "30_days", Figures> | null;
  levels: ({ level: string } & Figures)[];
  before: { stretches: number; cost: number };
  /** `since` is in UTC, or null for a machine that isn't connected. */
  up_now: { name: string; price: number; since: string | null; cost: number }[];
  spent: Record<"today" | "7_days", number>;
}

/** What the rented machines cost. Throws a ToolFailed when a file of the figures or one of hive's tokens can't be read, or when the dispatcher can't say how its machines stand or what they cost. */
export async function getRentUsage(): Promise<RentUsage> {
  const hidden: Hidden = { ...hiding(ownTokens(), []), addresses: true }; // A machine's name can have its address in it, and so can an error.
  try {
    return await usageNow(hidden);
  } catch (error) {
    throw error instanceof HiveError ? new ToolFailed(reason(error.message, hidden)) : error;
  }
}

async function usageNow(hidden: Hidden): Promise<RentUsage> {
  const [stretches, now] = [endedStretches(), Date.now()];
  const [today, week, month] = (usageAt(stretches, now) ?? []).map(figuresOf);
  const before = beforeAt(stretches, now);
  const { machines, cost } = await rentedNow();
  return {
    periods: today === undefined ? null : { today, "7_days": week!, "30_days": month! },
    levels: levelsAt(stretches, now).map(([level, sums]) => ({ level: shown(level, hidden), ...figuresOf(sums) })),
    before: { stretches: before.count, cost: rounded(before.cost) },
    up_now: machines.map(({ name, price, since, cost }) => ({ name: shown(name, hidden), price, since: since === null ? null : new Date(since).toISOString(), cost: rounded(cost) })),
    spent: { today: rounded(cost.today), "7_days": rounded(cost.week) },
  };
}

const figuresOf = ({ up, busy, cost, idle }: Sums): Figures => ({ up_hours: rounded(up), run_hours: rounded(busy), cost: rounded(cost), idle_cost: rounded(idle) });

/** The number to 2 places after the point, as the commands print it. */
const rounded = (amount: number) => Number(amount.toFixed(2));
