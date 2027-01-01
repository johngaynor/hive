// What the tool get_fleet of hive remote gives: the machines that run the tests, the
// level at which the dispatcher rents, why a rent was refused and what the dispatcher
// did to rent and give back. Each field is picked by itself, since what the dispatcher
// says of a machine also has folders and costs. It goes by the files of the dispatcher
// and by what that says, as the tiles Fleet and Autoscaler in Herdr do, and never asks
// AWS or another machine.

import { isIP } from "node:net";
import { HiveError, saidBy } from "../error.ts";
import type { Level } from "../runner/figures.ts";
import { holdsAt, readLevels } from "../runner/level.ts";
import { pricesIn, pricesText } from "../runner/prices.ts";
import { HELD, OWN } from "../runner/reach.ts";
import { readScaled } from "../runner/scaler-log.ts";
import type { GaveBack, Refused, Rented, ScalerLine } from "../runner/scaler-log.ts";
import { standsHere } from "../runner/stands.ts";
import type { Stand } from "../runner/stands.ts";
import { ToolFailed, hiding, ownTokens, reason, shown } from "./texts.ts";
import type { Hidden } from "./texts.ts";

/** How many lines of what the dispatcher did are given at most. */
const MOST_DID = 20;

/** A machine, as the tool gives it. */
interface GivenMachine {
  name: string;
  /** Whether it has a price. */
  rented: boolean;
  /** In dollars for an hour. */
  price: number | null;
  tier: number;
  state: "busy" | "free" | "off" | "held" | "lost";
  /** Why it is held or lost. */
  why: string | null;
  /** The number of the run that it has. */
  run: number | null;
}

/** The price of a machine, by the dispatcher's name for it. */
type PriceOf = (worker: string) => number | null;

type Did = Rented | GaveBack | Refused;

export interface Fleet {
  dispatcher_runs: boolean;
  /** This computer, and then the others by name. */
  machines: GivenMachine[];
  level: Level;
  /** In UTC. */
  level_until: string | null;
  /** What went wrong when hive tried to rent a machine, or when it asked AWS which ones are rented, which it also does when it has none to rent. */
  refused: string | null;
  /** The oldest first. */
  did: Pick<Did, "time" | "did" | "machines" | "why">[];
}

/** How things stand now. Throws a ToolFailed that says why when one of hive's tokens, the level, the prices or what the dispatcher did can't be read, or the dispatcher can't answer. */
export async function getFleet(): Promise<Fleet> {
  const hidden: Hidden = { ...hiding(ownTokens(), []), more: withoutAddresses };
  try {
    const stands = await standsHere();
    if (stands !== null && stands.renting === undefined) throw new ToolFailed("The dispatcher is of an older hive, so it doesn't go by the level."); // Or the level would stand there as one that it rents at.
    const priceOf: PriceOf = stands === null ? () => null : pricesIn(pricesText());
    const { level, ends } = holdsAt(readLevels(), Date.now());
    return {
      dispatcher_runs: stands !== null,
      machines: (stands?.machines ?? []).map((machine, i) => asGiven(machine, i === 0, priceOf, hidden)),
      level,
      level_until: ends === null ? null : new Date(ends).toISOString(),
      refused: refusedIn(stands?.renting?.why ?? null, hidden),
      did: didHere(hidden),
    };
  } catch (error) {
    if (!(error instanceof HiveError) || error instanceof ToolFailed) throw error;
    throw new ToolFailed(reason(error.message, hidden));
  }
}

/** The machine as the tool gives it. The first one is this computer, which goes by OWN here also when it has a name of its own, and can't have a price. */
function asGiven({ name, state, why, tier = 1, run }: Stand, isHere: boolean, priceOf: PriceOf, hidden: Hidden): GivenMachine {
  const price = isHere ? null : priceOf(name); // The dispatcher gives none for one that has gone.
  const isAway = state === "unreachable";
  const stands = isAway ? (why === HELD ? "held" : "lost") : state === "idle" ? "free" : state;
  return { name: isHere ? OWN : shown(name, hidden), rented: price !== null, price, tier, state: stands, why: isAway && why !== null ? reason(why, hidden) : null, run: run ?? null };
}

/** What hive says first of a launch that AWS refused, which isn't why. */
const OPENING = /^No machine was rented as \S+\. AWS said:\s*/;

const refusedIn = (why: string | null, hidden: Hidden) => (why === null ? null : reason(why.replace(OPENING, ""), hidden));

/** Whether it is a line on a rent or a machine that was given back, and not on a change of the level, and has all that one has. */
function isDid(line: ScalerLine): line is Did {
  const { did, machines, why } = line as Partial<Record<keyof Did, unknown>>;
  return ["rented", "gave-back", "refused"].includes(did as string) && typeof why === "string" && Array.isArray(machines) && machines.every((name) => typeof name === "string");
}

/** The newest lines. The file isn't always in the order of its times, and of two lines with the same time, the later one in the file is the newer. */
function didHere(hidden: Hidden): Fleet["did"] {
  let lines: ScalerLine[];
  try {
    lines = readScaled();
  } catch (error) {
    throw new ToolFailed(`hive can't read what the dispatcher did: ${reason(saidBy(error), hidden)}`); // Any error, as one from reading the file, which isn't a HiveError.
  }
  const newest = lines.filter(isDid).sort((a, b) => Date.parse(a.time) - Date.parse(b.time)).slice(-MOST_DID);
  return newest.map(({ time, did, machines, why }) => ({ time: new Date(time).toISOString(), did, machines: machines.map((name) => shown(name, hidden)), why: shown(why, hidden) }));
}

/** What names an AWS account: the message that AWS encodes, which has the account in it, an ARN, and a number of 12 digits. */
const ENCODED = /(Encoded authorization failure message: )\S+/g;
const ARN = /\barn:[^\s"'`]*[^\s"'`.,;:!?)\]}]/g;
const ACCOUNT = /(?<!\d)\d{12}(?!\d)/g;

/** What may be an IPv6 address, maybe with an IPv4 one at its end and a zone, or with a port or a colon after it. */
const MAYBE_V6 = /(?<!\w)[\da-f]*:[\da-f]*:[\da-f:.]*(?:%\w+)?/gi;
const MAYBE_V4 = /(?<!\d)(?<!\d\.)\d{1,3}(?:\.\d{1,3}){3}(?!\d)/g;

/** The text with `<address>` in place of each IP address, and `<account>` in place of what names an AWS account. */
function withoutAddresses(text: string): string {
  return text.replace(ENCODED, "$1<account>").replace(ARN, "<account>").replace(MAYBE_V6, withoutAddress).replace(MAYBE_V4, withoutAddress).replace(ACCOUNT, "<account>");
}

/** `<address>` in place of the longest address that `found` starts with, or `found` as it is when that is none. */
function withoutAddress(found: string): string {
  for (let end = found.length; end > 1; end--) if (isIP(found.slice(0, end)) !== 0) return `<address>${found.slice(end)}`;
  return found;
}
