// What each rented machine that runs the tests costs for an hour, as
// ~/.hive/dispatcher/prices says, with one `<price> <name>` line for each. A
// machine with a price is a rented one. Only the user of this computer can write
// that folder, so no worker can set a price. As in tiers.ts, the names are
// compared with bare(). This computer can't have a price.

import { hostname } from "node:os";
import { HiveError } from "../error.ts";
import { hiveFolder, read, save } from "../files.ts";
import { OWN, bare, dispatcherFile, isName, isOwnName, ownName } from "./reach.ts";
import type { RentedCost, WorkerState } from "./reach.ts";
import { costAt, costOf, savedAt } from "./rented.ts";
import type { UpTime } from "./rented.ts";
import { standsHere } from "./stands.ts";
import type { Stands } from "./stands.ts";
import { isOf, nameOf } from "./tiers.ts";

/** A rented machine as the file gives it, with its price in dollars for an hour. */
interface PriceLine {
  price: number;
  name: string;
}

/** A machine that the dispatcher lists beside this computer. One whose worker has gone is listed too. */
export interface Listed {
  name: string;
  /** Whether its worker is there, or undefined when the dispatcher is of an older hive, which doesn't say. */
  isConnected: boolean | undefined;
  /** Since when it is up and what it has cost, for one that is connected and has a price, or undefined when the dispatcher is of an older hive. */
  rented?: WorkerState["rented"];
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

/** The price of the machine for an hour, by its first line, or null when it has none. */
const priceOf = (lines: PriceLine[], worker: string): number | null => lines.find(({ name }) => isOf(name, worker))?.price ?? null;

/** The price of each worker for an hour that the text of the file gives, by the dispatcher's name for the worker, or null for one that isn't rented. */
export function pricesIn(text: string, here = hereNow()): (worker: string) => number | null {
  const lines = priceLines(text, here);
  return (worker) => priceOf(lines, worker);
}

/** The machines that have a price by the text of the file, each with its price and its name as the file has it. */
export const pricedIn = (text: string) => priceLines(text, hereNow());

/** The names of those machines. */
export const pricedNames = (text: string) => pricedIn(text).map(({ name }) => name);

/** Those that are connected first, so that a name that two have stands for one that is there. */
export function connectedFirst(others: Listed[]): Listed[] {
  return [...others].sort((a, b) => Number(b.isConnected === true) - Number(a.isConnected === true)); // Which is stable.
}

/** Whether the machine is connected, by the first of `known`, as connectedFirst gives them, that has its name. One that isn't listed isn't. It throws a HiveError when the dispatcher lists it but is of an older hive, which doesn't say. */
export function isThere(known: Listed[], name: string): boolean {
  const its = known.find((one) => isOf(one.name, name));
  if (its === undefined) return false;
  if (its.isConnected === undefined) throw new HiveError(`The dispatcher is of an older hive, so it can't say whether ${its.name} is connected. Stop it, then start it again.`);
  return its.isConnected;
}

/**
 * What the file `before` is to be once the machine named `given` costs `price` dollars an hour, or has no price for 0,
 * and what to say of it. `others` are the machines that the dispatcher lists beside this computer, or none when none
 * runs. It throws a HiveError when the price or the name can't be one, the name is this computer's, or the dispatcher
 * can't say whether the machine that gets a price is connected.
 */
export function priced(before: string, others: Listed[], given: string, price: string, here: Here): { text: string; said: string } {
  const to = price === "0" ? null : priceFrom(price);
  if (to === null && price !== "0") throw new HiveError(`A price is a number above 0 with at most 4 places after the point, such as 0.357 or 2, with no $, and ${price} is none.`);
  if (isHere(given, here)) throw new HiveError(`${given} is the dispatcher's own computer, so it can't have a price.`);
  const lines = priceLines(before, here);
  const known = connectedFirst(others);
  const name = nameOf(given, lines, known.map((one) => one.name), here.own, "price");
  const was = priceOf(lines, name);
  const kept = before.split("\n").filter((line) => {
    const one = lineIn(line);
    return one === null || !isOf(one.name, name);
  });
  const rest = kept.join("\n").replace(/([^\n])$/, "$1\n"); // So that a line added after it is one of its own.
  const text = was === to ? before : `${rest}${to === null ? "" : `${to} ${name}\n`}`;
  if (to === null) return { text, said: `${name} has no price any more, so it doesn't count as rented.` };
  const said = `${name} costs $${to} an hour while it is connected.`;
  if (isThere(known, name)) return { text, said };
  return { text, said: `${said}\nNo machine called ${name} is connected, so its price counts once one by that name connects.` };
}

/** A moment in local time, such as 20 Dec 14:02. */
export function momentOf(time: number): string {
  const at = new Date(time);
  const clock = [at.getHours(), at.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");
  return `${at.getDate()} ${at.toLocaleDateString("en-US", { month: "short" })} ${clock}`;
}

/** A machine with a price, by the dispatcher's own name for it, or the file's when the dispatcher doesn't list it. */
interface RentedMachine {
  name: string;
  /** What it costs for an hour, in dollars. */
  price: number;
  /** Since when it is up, in milliseconds since 1970, or null when it isn't connected. */
  since: number | null;
  /** What it has cost since then, in dollars, or for one that isn't connected, what it had cost when that is less than 5 minutes ago. */
  cost: number;
}

/** Since when the machine is up, or null when it isn't connected, and what it has cost, in dollars. `gone` are the times of those that aren't connected. */
function upOf(known: Listed[], gone: UpTime[], name: string): Pick<RentedMachine, "since" | "cost"> {
  if (!isThere(known, name)) {
    const [last] = gone.filter((time) => isOf(time.name, name)).sort((a, b) => b.heard - a.heard);
    return { since: null, cost: last === undefined ? 0 : costOf(last) };
  }
  const its = known.find((one) => isOf(one.name, name))!;
  if (its.rented === undefined) throw new HiveError(`The dispatcher is of an older hive, so it can't say since when ${its.name} is up. Stop it, then start it again.`);
  return { since: its.rented.since, cost: its.rented.cost };
}

/** The machines that have a price by the text of the file, by name. `gone` are the times of those that aren't connected. It throws a HiveError when the dispatcher can't say how one of them stands. */
function rentedIn(text: string, others: Listed[], gone: UpTime[], here: Here): RentedMachine[] {
  const lines = priceLines(text, here);
  const known = connectedFirst(others);
  return lines
    .filter(({ name }, i) => lines.findIndex((line) => isOf(line.name, name)) === i) // The first line of a machine counts.
    .map(({ price, name }) => ({ name: known.find((one) => isOf(one.name, name))?.name ?? name, price, ...upOf(known, gone, name) }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** What all rented machines cost. It throws a HiveError when the dispatcher doesn't say it, for which `cost` is undefined. */
function saidCost(cost: RentedCost | undefined): RentedCost {
  if (cost === undefined) throw new HiveError("The dispatcher is of an older hive, so it can't say what the rented machines cost. Stop it, then start it again.");
  return cost;
}

/** A line for each rented machine by name, with its price, since when it is up and its cost so far, and then what all cost. With none, it is what to say of that, and then what all cost if that is anything in the last 7 days. `gone` are the times of the machines that aren't connected. It throws a HiveError when the dispatcher can't say how one of them stands, or what they cost, for which `cost` is undefined. */
export function listed(text: string, others: Listed[], gone: UpTime[], cost: RentedCost | undefined, here: Here): string {
  const rows = rentedIn(text, others, gone, here).map(({ name, price, since, cost }) => [name, `$${price} an hour`, since === null ? "not connected" : `since ${momentOf(since)}`, `$${cost.toFixed(2)}`]);
  const totals = ({ today, week }: RentedCost) => `\n\n${table([["Today", `$${today.toFixed(2)}`], ["7 days", `$${week.toFixed(2)}`]])}`;
  if (rows.length === 0) return `No machine has a price, so none counts as rented. Set one with hive machine price <name> <dollars>.${cost !== undefined && cost.week > 0 ? totals(cost) : ""}`;
  return `${table(rows)}${totals(saidCost(cost))}`;
}

/** Lines the cells of each column up on the left. */
export function table(rows: string[][]): string {
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((row) => row[i]!.length)));
  return rows.map((row) => row.map((cell, i) => cell.padEnd(widths[i]!)).join("   ").trimEnd()).join("\n");
}

/** The file as it is now, or empty when there is none. It throws a HiveError when it can't be read. */
export function pricesText(): string {
  const file = dispatcherFile("prices");
  try {
    return read(file) ?? "";
  } catch (error) {
    throw new HiveError(`The prices of the rented machines can't be read from ${file}: ${(error as Error).message}`);
  }
}

/** The machines that the dispatcher of this computer lists beside it, or none when none runs. */
export function othersIn(stands: Stands | null): Listed[] {
  return (stands?.machines.slice(1) ?? []).map(({ name, isConnected, rented }) => ({ name, isConnected, rented }));
}

const hereNow = (): Here => ({ own: ownName(), host: hostname() });

/** Whether that name stands for this computer, also by its hostname, so that it can't have a price. */
export const isThisComputer = (name: string) => isHere(name, hereNow());

/** Gives the machine that the user named that price for an hour, or none for 0, and says what it did. It throws a HiveError as priced does, and when the file can't be read or saved. */
export async function setPrice(given: string, price: string): Promise<string> {
  const others = othersIn(await standsHere());
  const before = pricesText();
  const { text, said } = priced(before, others, given, price, hereNow());
  keep(before, text);
  return said;
}

/** Takes the price of the machine called `given` away, as setPrice does for 0, but without asking the dispatcher, so that it also works when that can't answer. It throws a HiveError when the file can't be read or saved. */
export function removePrice(given: string): void {
  const before = pricesText();
  keep(before, priced(before, [], given, "0", hereNow()).text);
}

/** Saves the file as `text`, when that isn't what it was `before`. It throws a HiveError when it can't. */
function keep(before: string, text: string): void {
  if (text === before) return;
  const file = dispatcherFile("prices");
  try {
    hiveFolder("dispatcher");
    save(file, text);
  } catch (error) {
    throw new HiveError(`The prices of the rented machines can't be saved to ${file}: ${(error as Error).message}`);
  }
}

/** What tells of the rented machines now: the text of the file, what the dispatcher lists, the times of the machines that aren't connected, and what all cost. The times are those that the dispatcher saved, which are there with none running too, and what all cost goes by them then. It throws a HiveError when a file can't be read, or as standsHere does. */
async function readNow() {
  const text = pricesText(); // Before the dispatcher reads it, which then has each price that is in it.
  const stands = await standsHere();
  const [here, now] = [hereNow(), Date.now()];
  const saved = savedAt(now, pricesIn(text, here));
  return { text, others: othersIn(stands), gone: saved.times, cost: stands === null ? costAt(saved, now) : stands.rentedCost, here };
}

/** The rented machines, each with its price, since when it is up and its cost so far, and what all cost today and in the last 7 days, as hive machine price prints them. It throws a HiveError as listed and readNow do. */
export async function pricesNow(): Promise<string> {
  const { text, others, gone, cost, here } = await readNow();
  return listed(text, others, gone, cost, here);
}

/** The same as data, for hive remote. It throws a HiveError as pricesNow does, and also when the dispatcher doesn't say what all cost while no machine has a price. */
export async function rentedNow(): Promise<{ machines: RentedMachine[]; cost: RentedCost }> {
  const { text, others, gone, cost, here } = await readNow();
  return { machines: rentedIn(text, others, gone, here), cost: saidCost(cost) };
}
