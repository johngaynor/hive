// The tier of each machine that runs the tests, as ~/.hive/dispatcher/tiers
// says, with one `<tier> <name>` line for each machine that isn't in tier 1. The
// tier comes first, since this computer is written as OWN, which has a space. The
// dispatcher gives a waiting run to a free machine of the lowest tier that has
// one, and within a tier to the one that asked first. Only the user of this
// computer can write that folder, so no worker can set a tier. As in off.ts,
// this computer is written as OWN, and the others are compared with bare().

import { HiveError } from "../error.ts";
import { hiveFolder, read, save } from "../files.ts";
import { OWN, bare, dispatcherFile, isName, isOwnName, ownName } from "./reach.ts";
import { standsHere } from "./stands.ts";

/** A machine's tier as the file gives it. */
export interface TierLine {
  tier: number;
  name: string;
}

/** The file as it is now, or empty when there is none. It throws a HiveError when it can't be read. */
export function tiersText(): string {
  const file = dispatcherFile("tiers");
  try {
    return read(file) ?? "";
  } catch (error) {
    throw new HiveError(`The tiers of the machines can't be read from ${file}: ${(error as Error).message}`);
  }
}

/** The tier that `text` stands for, or null when it isn't a whole number from 1 up, written as such. */
function tierFrom(text: string): number | null {
  if (!/^[1-9][0-9]*$/.test(text)) return null;
  const tier = Number(text);
  return Number.isSafeInteger(tier) ? tier : null;
}

/** The line of the file that `line` is, or null for a blank one, one that starts with #, and one that can't be read. */
function lineIn(line: string): TierLine | null {
  const [, tier, name] = /^(\S+)\s+(.+)$/.exec(line.trim()) ?? [];
  if (tier === undefined || name === undefined || tier.startsWith("#")) return null;
  const found = tierFrom(tier);
  return found === null ? null : { tier: found, name };
}

/** The tiers that the text of the file gives. */
export function tierLines(text: string): TierLine[] {
  return text.split("\n").flatMap((line) => lineIn(line) ?? []);
}

/** Whether the line is that of the worker, by the dispatcher's name for it. */
export function isOf(name: string, worker: string): boolean {
  return worker === OWN ? name === OWN : name !== OWN && bare(name) === bare(worker);
}

/** The tier of the worker, by the dispatcher's name for it, which is 1 when the file gives it none. */
export function tierIn(lines: TierLine[], worker: string): number {
  return lines.find(({ name }) => isOf(name, worker))?.tier ?? 1;
}

/** The free requests for work in the order in which they are to get runs: the lowest tier first, and within a tier in the order that they have. */
export function inTierOrder<T extends { worker: string }>(free: T[], tierOf: (worker: string) => number): T[] {
  return [...free].sort((a, b) => tierOf(a.worker) - tierOf(b.worker)); // Which is stable.
}

/**
 * What the file `before` is to be once the machine named `given` is in `tier`, and what to say of it. `others` are
 * the names that the dispatcher lists beside this computer, or null when none runs, and `own` is this computer's name.
 * It throws a HiveError when the tier or the name can't be one.
 */
export function tiered(before: string, others: string[] | null, given: string, tier: string, own: string | null): { text: string; said: string } {
  const to = tierFrom(tier);
  if (to === null) throw new HiveError(`A tier is a whole number from 1 up, such as 2, and ${tier} is none.`);
  const lines = tierLines(before);
  const name = nameOf(given, lines, others, own, "tier");
  const shown = name === OWN ? (own ?? OWN) : name;
  const was = tierIn(lines, name);
  const kept = before.split("\n").filter((line) => {
    const one = lineIn(line);
    return one === null || !isOf(one.name, name);
  });
  const rest = kept.join("\n").replace(/([^\n])$/, "$1\n"); // So that a line added after it is one of its own.
  const text = was === to ? before : `${rest}${to === 1 ? "" : `${to} ${name}\n`}`;
  const said = was === to ? `${shown} was in tier ${to} for test runs already.` : `${shown} is in tier ${to} for test runs.`;
  if (name === OWN) return { text, said: others === null ? `${said}\nNo dispatcher is running, so this counts once one runs.` : said };
  if (others?.includes(name)) return { text, said };
  return { text, said: `${said}\nNo machine called ${shown} is connected, so its tier counts once one by that name connects.` };
}

/** The name under which the machine is kept: OWN for this computer, the dispatcher's own name or the file's for another, and otherwise the name given, which any worker can have. `what` is what the machine is to have, for the HiveError when no worker can have the name. */
export function nameOf(given: string, lines: { name: string }[], others: string[] | null, own: string | null, what: "tier" | "price"): string {
  if (given === OWN || isOwnName(given, own)) return OWN;
  const found = [...(others ?? []), ...lines.map(({ name }) => name).filter((name) => name !== OWN)].find((name) => bare(name) === bare(given));
  if (found !== undefined) return found;
  if (!isName(given)) throw new HiveError(`No worker can be called ${given}, so it can't have a ${what}.`);
  return given;
}

/** Puts the machine that the user named in that tier for test runs, and says what it did. It throws a HiveError when the tier or the name can't be one, and when the file can't be read or saved. */
export async function setTier(given: string, tier: string): Promise<string> {
  const stands = await standsHere();
  const before = tiersText();
  const { text, said } = tiered(before, stands === null ? null : stands.machines.slice(1).map(({ name }) => name), given, tier, ownName());
  keep(before, text);
  return said;
}

/** Takes the tier of the machine called `given` away, as setTier does for 1, but without asking the dispatcher, so that it also works when that can't answer. It throws a HiveError when no worker can have the name, and when the file can't be read or saved. */
export function removeTier(given: string): void {
  const before = tiersText();
  keep(before, tiered(before, null, given, "1", ownName()).text);
}

/** Saves the file as `text`, when that isn't what it was `before`. It throws a HiveError when it can't. */
function keep(before: string, text: string): void {
  if (text === before) return;
  const file = dispatcherFile("tiers");
  try {
    hiveFolder("dispatcher");
    save(file, text);
  } catch (error) {
    throw new HiveError(`The tiers of the machines can't be saved to ${file}: ${(error as Error).message}`);
  }
}
