// What each rented machine that runs the tests costs for an hour, as
// ~/.hive/dispatcher/prices says, with one `<price> <name>` line for each. A
// machine with a price is a rented one. Only the user of this computer can write
// that folder, so no worker can set a price. As in tiers.ts, the names are
// compared with bare(). This computer can't have a price.

import { hostname } from "node:os";
import { HiveError } from "../error.ts";
import { hiveFolder, read, save } from "../files.ts";
import { OWN, bare, dispatcherFile, isName, isOwnName, ownName } from "./reach.ts";
import { standsHere } from "./stands.ts";
import { isOf, nameOf } from "./tiers.ts";

/** A rented machine as the file gives it, with its price in dollars for an hour. */
interface PriceLine {
  price: number;
  name: string;
}

/** A machine that the dispatcher lists beside this computer. One whose worker has gone is listed too. */
export interface Listed {
  name: string;
  isConnected: boolean;
}

/** What this computer is called: the name that the user gave it, or null for none, and its hostname. */
interface Here {
  own: string | null;
  host: string;
}

/** The price that `text` stands for, or null when it isn't a number above 0 with at most 4 places after the point, written as such. */
function priceFrom(text: string): number | null {
  if (!/^(0|[1-9][0-9]*)(\.[0-9]{1,4})?$/.test(text)) return null;
  const price = Number(text);
  return price > 0 && Number.isSafeInteger(Math.trunc(price)) ? price : null;
}

/** Whether `name` stands for the dispatcher's own computer. A worker by its hostname is no other machine, as standsIn has it. */
function isHere(name: string, { own, host }: Here): boolean {
  return name === OWN || isOwnName(name, own) || bare(name) === bare(host);
}

/** The line of the file that `line` is, or null for one that counts for nothing: a blank one, one that starts with #, and one that can't be read. */
function lineIn(line: string): PriceLine | null {
  const [, text, name] = /^(\S+)\s+(\S+)$/.exec(line.trim()) ?? [];
  if (text === undefined || name === undefined || !isName(name)) return null;
  const price = priceFrom(text);
  return price === null ? null : { price, name };
}

/** The prices that the text of the file gives, without any for this computer. */
function priceLines(text: string, here: Here): PriceLine[] {
  return text.split("\n").flatMap((line) => lineIn(line) ?? []).filter(({ name }) => !isHere(name, here));
}

/** Those that are connected first, so that a name that two have stands for one that is there. */
function connectedFirst(others: Listed[]): Listed[] {
  return [...others].sort((a, b) => Number(b.isConnected) - Number(a.isConnected)); // Which is stable.
}

/**
 * What the file `before` is to be once the machine named `given` costs `price` dollars an hour, or has no price for 0,
 * and what to say of it. `others` are the machines that the dispatcher lists beside this computer, or none when none
 * runs. It throws a HiveError when the price or the name can't be one, or the name is this computer's.
 */
export function priced(before: string, others: Listed[], given: string, price: string, here: Here): { text: string; said: string } {
  const to = price === "0" ? null : priceFrom(price);
  if (to === null && price !== "0") throw new HiveError(`A price is a number above 0 with at most 4 places after the point, such as 0.357 or 2, with no $, and ${price} is none.`);
  if (isHere(given, here)) throw new HiveError(`${given} is the dispatcher's own computer, so it can't have a price.`);
  const lines = priceLines(before, here);
  const known = connectedFirst(others);
  const name = nameOf(given, lines, known.map((one) => one.name), here.own, "price");
  const was = lines.find((line) => isOf(line.name, name))?.price ?? null;
  const kept = before.split("\n").filter((line) => {
    const one = lineIn(line);
    return one === null || !isOf(one.name, name);
  });
  const rest = kept.join("\n").replace(/([^\n])$/, "$1\n"); // So that a line added after it is one of its own.
  const text = was === to ? before : `${rest}${to === null ? "" : `${to} ${name}\n`}`;
  if (to === null) return { text, said: `${name} has no price any more, so it doesn't count as rented.` };
  const said = `${name} costs $${to} an hour while it is connected.`;
  if (known.some((one) => one.isConnected && isOf(one.name, name))) return { text, said };
  return { text, said: `${said}\nNo machine called ${name} is connected, so its price counts once one by that name connects.` };
}

/** A line for each rented machine by name, with its price and whether it is connected, or what to say when there is none. The dispatcher's own name for a machine comes before the file's. */
export function listed(text: string, others: Listed[], here: Here): string {
  const lines = priceLines(text, here);
  const known = connectedFirst(others);
  const rows = lines
    .filter(({ name }, i) => lines.findIndex((line) => isOf(line.name, name)) === i) // The first line of a machine counts.
    .map(({ price, name }) => {
      const its = known.find((one) => isOf(one.name, name));
      return { name: its?.name ?? name, costs: `$${price} an hour`, stands: its?.isConnected ? "connected" : "not connected" };
    })
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  if (rows.length === 0) return "No machine has a price, so none counts as rented. Set one with hive machine price <name> <dollars>.";
  const widest = (cells: string[]) => Math.max(...cells.map((cell) => cell.length));
  const [names, costs] = [widest(rows.map((row) => row.name)), widest(rows.map((row) => row.costs))];
  return rows.map((row) => `${row.name.padEnd(names)}  ${row.costs.padEnd(costs)}  ${row.stands}`).join("\n");
}

/** The file as it is now, or empty when there is none. */
function pricesText(): string {
  return read(dispatcherFile("prices")) ?? "";
}

/** The machines that the dispatcher of this computer lists beside it, or none when none runs. One of an older hive doesn't say which are connected, so none counts as such. */
async function othersNow(): Promise<Listed[]> {
  const stands = await standsHere();
  return (stands?.machines.slice(1) ?? []).map(({ name, isConnected }) => ({ name, isConnected: isConnected === true }));
}

const hereNow = (): Here => ({ own: ownName(), host: hostname() });

/** Gives the machine that the user named that price for an hour, or none for 0, and says what it did. It throws a HiveError when the price or the name can't be one, or the name is this computer's. */
export async function setPrice(given: string, price: string): Promise<string> {
  const others = await othersNow();
  const before = pricesText();
  const { text, said } = priced(before, others, given, price, hereNow());
  if (text !== before) {
    hiveFolder("dispatcher");
    save(dispatcherFile("prices"), text);
  }
  return said;
}

/** The rented machines, each with its price and whether it is connected. */
export async function pricesNow(): Promise<string> {
  return listed(pricesText(), await othersNow(), hereNow());
}
