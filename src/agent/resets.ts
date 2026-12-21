// What hive says of a session that stopped at a usage limit of its account, or
// since the account or API key had no credit left, and of when a limit starts
// again. The log, the Dashboard, the watch and the notifier all say it alike.

/** Why a session stopped short of its answer, when that was a limit. */
export interface Limit {
  /** A usage limit, which starts again in time, or no credit left, which takes money. */
  kind: "usage" | "credits";
  /** When the usage limit starts again, where Claude Code said so. */
  resets?: Date | undefined;
  /** Which usage limit it was, where Claude Code said so. */
  name?: "5-hour" | "weekly" | undefined;
}

/** Such as 3:40pm, with the weekday when it isn't today, and the date in place of that when it is today's weekday, a week from now. */
export function clock(at: Date, now: Date): string {
  const minutes = at.getMinutes() === 0 ? "" : `:${String(at.getMinutes()).padStart(2, "0")}`;
  const time = `${at.getHours() % 12 || 12}${minutes}${at.getHours() < 12 ? "am" : "pm"}`;
  if (at.toDateString() === now.toDateString()) return time;
  const day = at.getDay() === now.getDay() ? ({ month: "short", day: "numeric" } as const) : ({ weekday: "short" } as const);
  return `${at.toLocaleDateString("en-US", day)} ${time}`;
}

/** What the session did, to follow "the session ", such as `stopped at the weekly limit, which resets Mon 6am`. `said` is Claude Code's own text, of which it gives the first line where it tells more than the limit does, such as when the limit resets. */
export function limitLine({ kind, resets, name }: Limit, said: string, now = new Date()): string {
  const text = said.trim().split("\n")[0]!.trim();
  if (kind === "credits") return `stopped, since the account or API key has no credit left to pay for it: ${text}`;
  const limit = name === undefined ? "a usage limit" : `the ${name} limit`;
  return resets === undefined ? `stopped at ${limit}: ${text}` : `stopped at ${limit}, which resets ${clock(resets, now)}`;
}

/** How a step that stopped at a limit is shown, from why its session gave no answer, which starts with the line that limitLine gives: such as `build stopped at the weekly limit, which resets Mon 6am`. */
export function stoppedText(step: string, why: string): string {
  return `${step} ${why.split("\n")[0]!.replace(/^the session /, "")}`;
}
