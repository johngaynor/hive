// What the Usage section last read of the Claude accounts, which it shares so
// that the settings can show every account, and what both say of an account.
// Also the account that the section shows, which is picked in the settings and
// kept by its name, so that Herdr has it still when it starts again.
// It is a file of its own since limits.js imports settings.js, which would else
// have to import limits.js back. It also runs limits.ts, for the Usage section,
// for the bar's Usage widget in a layout with no such section, and for the block at the
// left of the head row in hive-v3, which has no Usage section.
import { appHome, exec, setShared, shared, window } from "herdr";

/** How often the limits are read, as the Usage section does. */
export const LIMITS_MS = 2 * 60_000;

/** What limits.ts prints: the billing, the agents' account, the API key and the accounts with their limits. It throws an Error that says why when limits.ts couldn't run. */
export async function readLimits() {
  const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/limits.ts`]);
  if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
  return JSON.parse(stdout);
}

const USAGE = "hive-usage";
const PICK = "hive-usage-pick";
/** From how much used a limit is in each colour, in percent. */
const WARNING = 75;
const CRITICAL = 90;
export const NO_LIMITS = "None: signed out, or on an API key.";

/** The accounts as limits.ts gave them when the Usage section, or the part that reads in its place, last read them in this run of Herdr, or null before that. Herdr keeps shared values when it starts again, so that part clears it when it starts. */
export function usage() {
  return shared(USAGE) ?? null;
}

export function tellUsage(accounts) {
  if (JSON.stringify(accounts) !== JSON.stringify(usage())) setShared(USAGE, accounts); // It has every part of Herdr drawn again.
}

/** The reads of the limits by a part of the panel that isn't the Usage section, while no such section reads them. */
export class UsageReads {
  /** Whether a read of limits.ts is running, whether there has been one, and whether this part was the one to read the limits when it last looked. */
  busy = false;
  readOnce = false;
  reading = false;

  /** Reads the limits while `reads` says that this part is the one to: on the timer, or else at once when that has just become its job, as when a layout with no Usage section comes on, or the bar or its Usage is switched on. */
  look(cx, reads, timed) {
    const now = reads && (timed || !this.reading);
    this.reading = reads;
    if (now) this.read(cx);
  }

  /** Has limits.ts read the limits, and shares the accounts that it read, as the Usage section does. Not while the window can't be seen, but for the first read. */
  read(cx) {
    if (this.busy || (this.readOnce && window()?.visible === false)) return;
    this.busy = true;
    this.readOnce = true;
    cx.spawn(async (cx) => {
      let accounts;
      try {
        ({ accounts } = await readLimits());
      } catch (error) {
        accounts = [{ name: null, limits: null, problem: error.message }]; // Old figures would pass for the ones now.
      }
      this.busy = false;
      tellUsage(accounts);
      cx.notify();
    });
  }
}

const SPEND = "hive-spend";

/** What spend.ts last said of the organization's API spend this month, as `{ spend }` or `{ problem }`, or null when there is no Admin key, or before the settings first read it. */
export function spend() {
  return shared(SPEND) ?? null;
}

export function tellSpend(answer) {
  if (JSON.stringify(answer) !== JSON.stringify(spend())) setShared(SPEND, answer); // It has every part of Herdr drawn again.
}

/** The name of the account that was picked in the settings, or null when none was. Unlike the usage, it is kept from Herdr's last run. */
export function picked() {
  return shared(PICK) ?? null;
}

export function pick(name) {
  if (name !== picked()) setShared(PICK, name); // It has every part of Herdr drawn again.
}

/** The account to show of `accounts`: the one named `name`, by default the one picked, or else the first, the one `claude` is signed in to. */
export function shown(accounts, name = picked()) {
  return (name === null ? undefined : accounts.find((account) => account?.name === name)) ?? accounts[0];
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
