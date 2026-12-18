// What the Usage section last read of the Claude accounts, which it shares so
// that the settings can show every account, and what both say of an account.
// It is a file of its own since limits.js imports settings.js, which would else
// have to import limits.js back.
import { setShared, shared } from "herdr";

const USAGE = "hive-usage";
/** From how much used a limit is in each colour, in percent. */
const WARNING = 75;
const CRITICAL = 90;
export const NO_LIMITS = "None: signed out, or on an API key.";

/** The accounts as limits.ts gave them when the Usage section last read them in this run of Herdr, or null before that. Herdr keeps shared values when it starts again, so the section clears it when it starts. */
export function usage() {
  return shared(USAGE) ?? null;
}

export function tellUsage(accounts) {
  if (JSON.stringify(accounts) !== JSON.stringify(usage())) setShared(USAGE, accounts); // It has every part of Herdr drawn again.
}

const SPEND = "hive-spend";

/** What spend.ts last said of the organization's API spend this month, as `{ spend }` or `{ problem }`, or null when there is no Admin key, or before the settings first read it. */
export function spend() {
  return shared(SPEND) ?? null;
}

export function tellSpend(answer) {
  if (JSON.stringify(answer) !== JSON.stringify(spend())) setShared(SPEND, answer); // It has every part of Herdr drawn again.
}

/** What to draw of a limit. One that has started again since has no figure, as one that isn't known. */
export function row(t, name, limit) {
  if (!limit || limit.resetsAt <= Date.now()) return { name, figure: "–", ink: t.dim, used: 0, color: t.accent, resets: "" };
  const used = Math.min(100, Math.round(limit.used));
  // Herdr has no name of its own for a warning. The colour of what needs you is the same orange.
  const color = used >= CRITICAL ? t.ansi1 : used >= WARNING ? t.blocked : t.accent;
  return { name, figure: `${used}%`, ink: t.foreground, used, color, resets: limit.resets };
}

/** What is said of an account in place of its figures: why it has none, or null when it has them. */
export const noteOf = ({ limits, problem = null }) => problem ?? (limits === null ? NO_LIMITS : null);
