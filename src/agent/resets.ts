// How hive says when a Claude usage limit resets, the same in the panel's Usage
// section as in a card that waits for one.

/** Such as 3:40pm, with the weekday when it isn't today, and the date in place of that when it is today's weekday, a week from now. */
export function clock(at: Date, now: Date): string {
  const minutes = at.getMinutes() === 0 ? "" : `:${String(at.getMinutes()).padStart(2, "0")}`;
  const time = `${at.getHours() % 12 || 12}${minutes}${at.getHours() < 12 ? "am" : "pm"}`;
  if (at.toDateString() === now.toDateString()) return time;
  const day = at.getDay() === now.getDay() ? ({ month: "short", day: "numeric" } as const) : ({ weekday: "short" } as const);
  return `${at.toLocaleDateString("en-US", day)} ${time}`;
}

/** A reset to the nearest minute, since Claude gives it a moment before the hour at times. */
export function toMinute(at: number): Date {
  return new Date(Math.round(at / 60_000) * 60_000);
}
