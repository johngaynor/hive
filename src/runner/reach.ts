// How hive test and the workers reach the dispatcher: where its files are, how to
// ask it something, and the lines that tell of a run.
//
// It has two tokens. The workers' lets whoever has it take runs and report on
// them, and each worker's computer has a copy. Its own lets whoever has it run any
// code on each machine that has a worker, so it never leaves the dispatcher's
// computer, and works only from there. Both are only ever read from their files,
// sent to the dispatcher, and looked for by hive remote in what it answers, to take
// them out. They are in no argument, environment or output.

import { lookup } from "node:dns/promises";
import { existsSync, readFileSync } from "node:fs";
import { request } from "node:http";
import type { ClientRequest } from "node:http";
import { BlockList, isIP, isIPv6 } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { HiveError, saidBy } from "../error.ts";
import { read } from "../files.ts";
import { heldSince, isHeld } from "../lock.ts";

/** Where what runs on the dispatcher's own computer reaches it. */
export const HOST = "127.0.0.1";

/** The port when none is named, which is hive on the keys of a phone. */
export const PORT = 4483;

/**
 * Which way the dispatcher and a worker talk to each other. Make it one higher
 * with each change to that: a route, a header, or a line of a run, with what
 * worker.sh puts in the output. A worker whose number is another gets no runs.
 * For it to hear why, `GET /work` with `worker`, `id` and `version` is never to
 * change, nor are the dispatcher's answers to it: 204, 401 for the token, and 409
 * with why as its text, and with the header OTHER_HIVE when this number is why. By
 * that header a worker knows to update itself.
 *
 * hive test has no such number, and one may wait while hive is updated. So `GET`
 * and `DELETE /runs/<id>` are never to change either, nor is what it is told of a
 * run in any way that an older one can't read. An older one sends the workers'
 * token, so those two take either. Nor has a dispatcher such a number
 * for hive test. So one that can run only some areas of the tests says so in each
 * answer about a run, in the header AREAS, one that can run a shard of them in
 * the header SHARDS, one that can keep a run for one machine in the header
 * PINNED, one that can have the tests of a run leave some areas out in the
 * header WITHOUT, one that can have a machine install packages for a run in
 * the header PACKAGES, and one that can have the pictures of the tests come back
 * in the header PICTURES, and hive test goes by those.
 */
export const PROTOCOL = 10; // 10 is the first whose worker takes in PICTURES whether the pictures of the tests are to come back.

/** The header that is `yes` in the dispatcher's answer to a worker whose PROTOCOL is another, and in no other answer. */
export const OTHER_HIVE = "x-other-hive";

/** The header that is `yes` in what a dispatcher that knows areas answers to hive test, and that has the areas of a run that goes to a worker, as a part of a URL. */
export const AREAS = "x-areas";

/** What the name of an area can be. It reaches a shell through the repo's justfile, so it has nothing in it that means something there, and can't be taken for an option. */
export const AREA = /^[\w./][\w./-]*$/;

/** The areas in a text that has them with a space between, as they are sent and kept. None stands for all the tests. */
export function areasIn(text: string | null | undefined): string[] {
  return text ? text.split(" ") : [];
}

/** The header that is `yes` in what a dispatcher that knows shards answers to hive test. */
export const SHARDS = "x-shards";

/** The header that is `yes` in what a dispatcher that knows runs that are pinned to one machine answers to hive test. */
export const PINNED = "x-pinned";

/** The header that is `yes` in what a dispatcher that knows TEST_WITHOUT answers to hive test, and that has the areas that the tests of a run are to leave out when it goes to a worker, as AREAS has those that it is of. */
export const WITHOUT = "x-without";

/** The header that has the apt packages that the tests of a run need, with a space between them, when hive test hands it in and when it goes to a worker, and that is `yes` in what a dispatcher that knows them answers to hive test. They are plain text there and in no URL, where many a + would take more room than node lets all headers have. */
export const PACKAGES = "x-packages";

/** The header that is `yes` when the pictures that the tests of a run make are to come back, as hive test hands it in and as it goes to a worker, and in what a dispatcher that knows them answers to hive test. Any other value is as none. With an older dispatcher, the run goes on and no picture comes back. */
export const PICTURES = "x-pictures";

/** What the name of an apt package can be. It reaches a command of root's, so it has nothing in it that means something to a shell, and can't be taken for an option. apt removes a package that is named with a - last. worker.sh checks it again. */
export const PACKAGE = /^[a-z0-9][a-z0-9+.-]*[a-z0-9+.]$/;

/** How many characters all packages of a repo can have, with a space between two, so that they fit in a header. docs/tests.md names it too. */
export const MOST_PACKAGES = 8000;

/** The packages in a text that has them with a space between, as they are sent and kept, or null when a name there can be no package's or they are too many. */
export function packagesIn(text: string): string[] | null {
  const packages = areasIn(text);
  return text.length <= MOST_PACKAGES && packages.every((name) => PACKAGE.test(name)) ? packages : null;
}

/** The header that has the shard of a run that goes to a worker, such as 2/4, or nothing when it is no shard. */
export const SHARD = "x-shard";

/** What a shard looks like, such as 2/4, with no more in it, since worker.sh puts it in the command that runs the tests. */
export const IS_SHARD = /^[1-9]\d{0,3}\/[1-9]\d{0,3}$/;

/** How worker.sh ends when it ended the tests itself, since no test had reported for long, or they went on after the last one. */
export const OVERDUE = 254;

/** How long a worker can have a run before it is ended, in milliseconds. docs/tests.md, and what agents are told, name it too. */
export const LIMIT = 60 * 60_000;

/** How much of a run's output can wait for whoever is to get it, in bytes, before the tests are held up. */
export const MOST_WAITING = 64 * 1024 * 1024;

/** How long a line from a worker can be, in bytes without its line break. A real one is at most one chunk of what the tests print, about 90 KB in base64. docs/tests.md names it too. */
export const LONGEST_LINE = 1024 * 1024;

/** The name of the worker on the dispatcher's own computer, as Herdr calls that. No other worker can have it, since it has a space. */
export const OWN = "this Mac";

/** Why a worker gets no runs that is held, which is how `why` of WorkerState tells it from one that is lost. */
export const HELD = "2 runs failed on it before any test started";

/** How worker.sh ends when it can't run the tests. */
export const NOT_RUN = 255;

/** What is so while the dispatcher's lock is held. */
export const DISPATCHING = "a dispatcher is running on this computer";

/** One of the dispatcher's files, which are in a folder of their own, where `runs` is a folder too. A worker's computer has only `token`, which is the workers'. `off` names the machines that are switched off for test runs, `held` those that get none since runs failed there before any test, `tiers` gives the tier of each machine that isn't in tier 1, `shown` names those that have shown that they can run tests, each with what it ran them with, `prices` gives what each rented machine costs for an hour, `up` since when each worker is up, `load.jsonl` how many machines and runs there were in each minute, and `scaler.jsonl` which machines the dispatcher rented and gave back by itself, which rents were refused and when the level changed, each with why. `renting` is the lock of the hive that rents machines at AWS, `rent-level` the level at which the dispatcher does so by itself, `rent-figures.json` which figures of the levels the user set, `rent-idle` how many minutes a rented machine has no run before the dispatcher gives it back at each level for which that file has no such time, until a command writes that file, `rent-shards` as how many shards a run of hive test goes at most, or whether it is split at all, at each level for which `rent-figures.json` has no shards, until a command writes that file, and `aws-profile` the AWS profile that hive asks AWS with. */
export function dispatcherFile(name: "lock" | "renting" | "rent-level" | "rent-figures.json" | "rent-idle" | "rent-shards" | "aws-profile" | "token" | "own-token" | "port" | "runs.db" | "runs" | "did.jsonl" | "off" | "held" | "tiers" | "shown" | "prices" | "up" | "load.jsonl" | "scaler.jsonl"): string {
  return path.join(homedir(), ".hive", "dispatcher", name);
}

/** The process of the dispatcher that runs on this computer, and since when, or null when none does. */
export function dispatcherOf(): { pid: number; since: Date } | null {
  return heldSince(dispatcherFile("lock"), DISPATCHING);
}

/** What is so while the notifier's lock is held. */
export const NOTIFYING = "a notifier is running on this computer";

/** One of the notifier's files, in a folder of their own: its lock, the chat that is paired, the user who paired it, the code that pairs one, where the updates go on from, the last event that it has seen to, the messages that it sent of events, and the last /new, which asked for a chat with Claude. `chats` is a folder, with one in it for each of those chats. */
export function notifierFile(name: "lock" | "chat" | "user" | "code" | "offset" | "events" | "sent" | "new" | "chats"): string {
  return path.join(homedir(), ".hive", "notifier", name);
}

/** The process of the notifier that runs on this computer, and since when, or null when none does. */
export function notifierOf(): { pid: number; since: Date } | null {
  return heldSince(notifierFile("lock"), NOTIFYING);
}

/** The chat that is paired, or null when none is. Throws a HiveError when that can't be read. */
export function pairedChat(): string | null {
  const file = notifierFile("chat");
  try {
    return read(file)?.trim() || null;
  } catch (error) {
    throw new HiveError(`${file} can't be read: ${saidBy(error)}`);
  }
}

/** Whether `chat` is a private chat, whose id is its person's. A group's is negative. */
export const isPrivate = (chat: string): boolean => /^\d+$/.test(chat);

/**
 * The one person whom the paired `chat` acts for: the user kept in `user`, or,
 * with no such file, as a hive pairs that kept none, the chat's own id when it
 * is a private chat's, which is its person's. Else why it acts for no one: a
 * group paired so, or a `user` file that can't be read or is empty.
 */
export function pairedPerson(chat: string): { person: string } | { not: string } {
  const unread = { not: "since who paired it can't be read from ~/.hive/notifier/user." };
  let user: string | null;
  try {
    user = read(notifierFile("user"));
  } catch {
    return unread;
  }
  if (user !== null) return user.trim() === "" ? unread : { person: user.trim() };
  if (isPrivate(chat)) return { person: chat };
  return { not: "which an older hive paired without keeping who paired it." };
}

/** What it takes to reach a dispatcher. With no token here, that is empty. */
export interface Dispatcher {
  host: string;
  port: number;
  token: string;
}

/** The dispatcher that runs on this computer, with its own token, or null when none does, or it can't take a run yet. One of an older hive has only the workers' token, and takes that for all. */
export function dispatcherHere(): Dispatcher | null {
  const file = dispatcherFile("port");
  if (!existsSync(file) || !isHeld(dispatcherFile("lock"), DISPATCHING)) return null;
  try {
    return { host: HOST, port: Number(readFileSync(file, "utf8")), token: tokenHere("own-token") || tokenHere() };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return null; // It has just ended.
  }
}

/** The token that this computer has in that file, which is the workers' unless another is named, or nothing when it has none. */
export function tokenHere(name: "token" | "own-token" = "token"): string {
  const file = dispatcherFile(name);
  return existsSync(file) ? readFileSync(file, "utf8").trim() : "";
}

/** The host and port in an address such as mac.local, 10.0.0.5:4483 or [fe80::1]:4483. */
export function addressIn(text: string): Pick<Dispatcher, "host" | "port"> {
  const [, v6, name, said = String(PORT)] = /^(?:\[([^\]\s]+)\]|([^\s:/@[\]]+))(?::(\d+))?$/.exec(text) ?? [];
  const [host, port] = [v6 ?? name, Number(said)];
  if (host === undefined || port < 1 || port > 65535) throw new HiveError(`${text} is no address of a dispatcher. Give its computer's name or IP address, such as mac.local, and :port after it when that isn't ${PORT}.`);
  return { host, port };
}

/** Whether a worker on another computer can have this name, which is also to be one for ssh. */
export function isName(text: string): boolean {
  return /^(?!-)[^\s\p{C}]{1,255}$/u.test(text);
}

/** The file in which the user can name this computer. */
function nameFile(): string {
  return path.join(homedir(), ".hive", "name");
}

/** The name that the user gave this computer, as its file has it now, or null when it has none that can be one. */
export function ownName(): string | null {
  try {
    const name = readFileSync(nameFile(), "utf8").trim();
    return isName(name) ? name : null;
  } catch {
    return null; // There is none, or it can't be read, which checkOwnName tells of.
  }
}

/** What this computer is called where a machine is named. */
export function ownNameOrOwn(): string {
  return ownName() ?? OWN;
}

/** What the worker called `worker` is called where that is read, which differs only for the dispatcher's own. */
export function shownName(worker: string): string {
  return worker === OWN ? ownNameOrOwn() : worker;
}

/** Whether `name` is the one that the user gave this computer, which no worker can have. */
export function isOwnName(name: string, own = ownName()): boolean {
  return own !== null && bare(name) === bare(own);
}

/** Throws a HiveError when the file with this computer's name has one that it can't have, or can't be read. */
export function checkOwnName(): void {
  const file = nameFile();
  let name: string;
  try {
    name = readFileSync(file, "utf8").trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw new HiveError(`This computer's name can't be read from ${file}: ${(error as Error).message}`);
  }
  if (name !== "" && !isName(name)) throw new HiveError(`This computer can't be called ${name}, which is the name in ${file}. Put one with no spaces there, such as john-ms-m5m, or remove the file.`);
}

/** The file in which the user can name the address that the dispatcher and hive remote listen on. */
export function addressFile(): string {
  return path.join(homedir(), ".hive", "address");
}

/** The IP address that the dispatcher or hive remote of this computer is to listen on, as its file has it now, or null when there is none, for HOST alone. It throws a HiveError when the file has anything else or can't be read, since neither may listen on every network then. `first` is what the one that asks is called at the start of a sentence. */
export function ownAddress(first: string): string | null {
  const file = addressFile();
  let address: string;
  try {
    address = readFileSync(file, "utf8").trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new HiveError(`The address to listen on can't be read from ${file}: ${(error as Error).message}`);
  }
  if (address === "") return null;
  if (isIP(address) === 0) throw new HiveError(`${first} can't listen on ${address}, which is in ${file}, since that is no IP address. Put one of this computer's there, such as its Tailscale address, or remove the file to listen only on ${HOST}, for this computer alone.`);
  if (isOneOf(address, ["0.0.0.0", "::"])) throw new HiveError(`${address}, which is in ${file}, isn't one address but stands for every network. Put one of this computer's IP addresses there, such as its Tailscale address, or remove the file to listen only on ${HOST}, for this computer alone.`);
  return isOneOf(address, [HOST]) ? HOST : address;
}

/** The networks that need no warning: this computer's loopback, which nothing leaves, and those from which Tailscale gives each computer its addresses, since it encrypts what goes between them. */
const SAFE: [network: string, prefix: number, family: "ipv4" | "ipv6"][] = [
  ["127.0.0.0", 8, "ipv4"], // Loopback in IPv4.
  ["::1", 128, "ipv6"], // Loopback in IPv6, which is one address.
  ["100.64.0.0", 10, "ipv4"], // Tailscale's in IPv4, which is the range for carrier-grade NAT, so a provider may use it too.
  ["fd7a:115c:a1e0::", 48, "ipv6"], // Tailscale's in IPv6, which is its own part of the private addresses.
];

/** Whether what crosses the network of this IP address, of the dispatcher or hive remote, may be unencrypted, in whatever way the address is written. It goes by the address alone, so it is also true for another VPN. With null, for HOST alone, nothing crosses one. */
export function mayNotEncrypt(address: string | null): boolean {
  if (address === null) return false;
  const list = new BlockList();
  for (const [network, prefix, family] of SAFE) list.addSubnet(network, prefix, family);
  return !list.check(address, isIPv6(address) ? "ipv6" : "ipv4");
}

/** How long the lookup of a dispatcher's name has, in milliseconds, before the worker goes on without it. docs/tests.md names it too. */
const LOOKUP_LIMIT = 2000;

/**
 * The first IP address that `host`, a name or an IP address, leads to and that mayNotEncrypt is true for, or null when it is true for none.
 * One is enough, since node may connect to any of them. When the name can't be looked up within `limit` milliseconds, it gives back why. It never fails.
 */
export async function unsafeAddressOf(host: string, { look = lookup as Look, limit = LOOKUP_LIMIT } = {}): Promise<{ address: string | null } | { why: string }> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`there was no answer in ${limit / 1000} seconds`)), limit);
  });
  try {
    const all = await Promise.race([look(host, { all: true }), late]);
    return { address: all.map(({ address }) => address).find(mayNotEncrypt) ?? null };
  } catch (error) {
    return { why: (error as Error).message };
  } finally {
    clearTimeout(timer); // Or it would hold up the end of hive install worker.
  }
}

/** Looks up all IP addresses of a name, and gives back an IP address as it is. */
type Look = (host: string, options: { all: true }) => Promise<{ address: string }[]>;

/** Whether an IP address is one of those, in whatever way it is written, such as ::ffff:127.0.0.1 for 127.0.0.1. */
function isOneOf(address: string, those: string[]): boolean {
  const family = (one: string) => (isIPv6(one) ? "ipv6" : "ipv4");
  const list = new BlockList();
  for (const one of those) list.addAddress(one, family(one));
  return list.check(address, family(address));
}

/** A computer's name in lower case, without the user in front and the .local after it, which a Mac's hostname may have or not. */
export function bare(name: string): string {
  return name.split("@").at(-1)!.toLowerCase().replace(/\.local$/, "");
}

/** What two names of one worker have in common: the user in front as it is, and the computer's name as bare() has it, since a worker that starts again may have it in another form. */
export function workerKey(name: string): string {
  return name === OWN ? OWN : `${name.slice(0, name.lastIndexOf("@") + 1)}${bare(name)}`;
}

/**
 * Begins a request to the dispatcher. It isn't a fetch, which gives up on an answer that is silent for 5 minutes, as slow tests can be.
 * When the connection breaks or `signal` stops it, whoever waits for the answer or reads it gets the error.
 */
export function ask({ host, port, token }: Dispatcher, method: "GET" | "POST" | "DELETE", route: string, query: Record<string, string>, signal?: AbortSignal): ClientRequest {
  const headers = token === "" ? {} : { authorization: `Bearer ${token}` };
  const made = request({ host, port, method, path: `${route}?${new URLSearchParams(query)}`, headers, agent: false, signal });
  made.on("error", () => {}); // Once the answer has begun, no one else here listens for it, and a version of node that gives one then would end this process.
  return made;
}

/**
 * What is told of a run, a line of JSON at a time. The dispatcher says whether it
 * waits or runs, with the machine when that is another one, how many runs go out
 * before it each time that changes, and why it goes back in the queue. The worker
 * tells the rest: what the tests print, in base64 so that each byte stays as it
 * is, and how the run ended, as its exit code or as why there is none, with
 * `overdue` when it was ended for going on too long, or with no test reporting. It tells
 * the dispatcher alone why a run couldn't start. When no worker can do the run,
 * the dispatcher says that it failed, and in `why` the reason of each worker, such
 * as `mini: just isn't installed`.
 */
export type Line = { waiting: true } | { place: number } | { running: true; on?: string } | { back: string } | { out: string } | { err: string } | { code: number; overdue?: true } | { failed: string; why?: string[] } | { unstarted: string };

/** What the dispatcher answers to `GET /state`, as JSON. Only hive on the dispatcher's own computer can ask for it, and no worker. */
export interface State {
  workers: WorkerState[];
  /** The checkout of each run that waits, in the order in which they would go out now. */
  waiting: string[];
  /** How many of those wait for the one machine that they are pinned to, and so hold up no run that isn't. It is left out when none does, and by a dispatcher of an older hive. */
  pinned?: number | undefined;
  /** The machine that each of those is pinned to, as the repo's hive.yaml names it, so one that several are pinned to is there as often. It is left out when none is pinned, and by a dispatcher of an older hive. */
  pinnedTo?: string[] | undefined;
  /** What all rented machines cost, also those that have left or have no price any more. A dispatcher of an older hive leaves it out. */
  rentedCost?: RentedCost | undefined;
  /** How it rents machines at AWS by itself. A dispatcher of an older hive leaves it out. */
  renting?: RentingState | undefined;
  /** That it rents for each shard that waits, also while a machine has another shard of the run. A dispatcher of an older hive leaves it out, also one that rents by itself only for shards with a mark that hive test no longer gives them. */
  rentsEachShard?: true | undefined;
  /** How many machines a run could still get beside those that are connected: the rented ones that are starting, as `starting` of `renting` has them, but for those that are switched off or held, and as many as the level's most leaves beyond all that are rented. While the dispatcher doesn't know which those are, as before its first look, it goes by the machines that have a price, and none counts as starting. It is left out when it is 0, at off, while it can't rent, as the `why` of `renting` says or since it never could read the figures of the levels, and by a dispatcher of an older hive. */
  mayCome?: number | undefined;
  /** The level at which it rents them, such as max. A dispatcher of an older hive leaves it out. */
  level?: string | undefined;
}

/** How the dispatcher rents machines at AWS by itself. */
export interface RentingState {
  /** How many machines are rented, or null when it hasn't looked yet or AWS couldn't say. */
  rented: number | null;
  /** Why AWS couldn't say, or why a machine couldn't be rented, or null when nothing failed. */
  why: string | null;
  /** How many of the machines that are idle now are spare. Only a hive test of an older hive goes by it, which leaves them out of the machines that it splits a run by. This one counts them. One whose worker has `isKept` isn't in it, since an older hive test leaves that out already. It is left out when none is, and by a dispatcher of an older hive. */
  spare?: number | undefined;
  /** How many of the rented machines are starting. Such a one isn't being given back, and no worker on it has connected since this dispatcher started. It is left out when none is, when `rented` is null, and by a dispatcher of an older hive. */
  starting?: number | undefined;
  /** How many machines it is giving back now. It is left out as `starting` is. */
  leaving?: number | undefined;
}

/** What all rented machines cost, in dollars, with the time that isn't ended yet. A day begins at the local midnight. */
export interface RentedCost {
  today: number;
  /** Today and the six days before it. */
  week: number;
}

/** What the dispatcher answers to `POST /purge`, as JSON: how many runs of each name it cancelled, sorted by name. Only hive on its own computer can ask for it. */
export interface Purged {
  cancelled: { name: string; runs: number }[];
}

/** What the dispatcher answers to `POST /cancel`, as JSON: the name of the run that it cancelled, as Purged has it. Only hive on its own computer can ask for it. */
export interface CancelledRun {
  name: string;
}

/** A worker, with one that has gone until it asks again or the dispatcher ends. */
export interface WorkerState {
  name: string;
  /** `off` is one that is switched off for test runs and has no run, whether or not its worker is there. */
  state: "busy" | "idle" | "unreachable" | "off";
  /** Why it is unreachable, which is that it has gone or can't do runs, and null otherwise. It may have written that itself. */
  why: string | null;
  /** Whether it is switched off for test runs, which a busy one can be too. A dispatcher of an older hive leaves it out. */
  isOff?: boolean | undefined;
  /** Its tier, from 1 up: it gets a run only when no machine of a lower tier is free. A dispatcher of an older hive leaves it out. */
  tier?: number | undefined;
  /** Whether its worker is there, also when it is switched off or can't do runs, which `state` doesn't tell from one that has gone. A dispatcher of an older hive leaves it out. */
  isConnected?: boolean | undefined;
  /** Whether it is kept for pinned runs while another machine that is connected and isn't kept could take runs, also a busy one. Only a hive test of an older hive goes by it, which leaves it out of the machines that it splits a run by. This one counts it, since it takes a run that isn't pinned while no other that could is free. It is left out otherwise, and by a dispatcher of an older hive. */
  isKept?: true | undefined;
  /** What it costs for an hour in dollars, since when it is up in milliseconds since 1970, and what it has cost since then. It is there for a rented machine that is connected, and a dispatcher of an older hive leaves it out. */
  rented?: { price: number; since: number; cost: number } | undefined;
  /** Since when it stands so, in milliseconds since 1970. */
  since: number;
  /** The checkout whose tests it runs, or null when it isn't busy. */
  checkout: string | null;
  /** How far its run is. It is left out when it isn't busy, and by a dispatcher of an older hive. */
  tests?: Tally | undefined;
  /** The areas of the tests that its run is of, or none when it is of them all. It is left out when it isn't busy, and by a dispatcher of an older hive. */
  areas?: string[] | undefined;
  /** The shard of `areas`, or of all the tests with none, that its run is, such as 2/4, or "" when it is no shard. It is left out as `areas` is. */
  shard?: string | undefined;
  /** The number of its run, which is the run's id in runs.db, and by which `POST /cancel` cancels it. It is left out as `areas` is. */
  run?: number | undefined;
}

/** How many tests of a run have ended, how many of those failed, and how many there are in all, or null when they don't say. */
export interface Tally {
  ended: number;
  failed: number;
  total: number | null;
}

/** Each field that some kind of line has. */
type Field<Kind = Line> = Kind extends Line ? keyof Kind : never;

const isTrue = (value: unknown) => value === true;
const isNumber = (value: unknown) => typeof value === "number";
const isString = (value: unknown) => typeof value === "string";

/** What each field of a line has to be, first the one that each kind of line is known by. */
const KINDS: Record<Exclude<Field, "on" | "overdue" | "why">, (value: unknown) => boolean> = { waiting: isTrue, place: isNumber, running: isTrue, back: isString, out: isString, err: isString, code: isNumber, failed: isString, unstarted: isString };
const FIELDS: Record<Field, (value: unknown) => boolean> = { ...KINDS, on: isString, overdue: isTrue, why: (value) => Array.isArray(value) && value.every(isString) };

/** Whether what was read as JSON is a line of a run. It may have fields besides that no line has. */
export function isLine(value: unknown): value is Line {
  if (typeof value !== "object" || value === null) return false;
  return Object.keys(KINDS).some((kind) => Object.hasOwn(value, kind)) && Object.entries(FIELDS).every(([field, isRight]) => !Object.hasOwn(value, field) || isRight((value as Record<string, unknown>)[field]));
}

export function asText(line: Line): string {
  return `${JSON.stringify(line)}\n`;
}

/** The line that `text` is, or null when it isn't one that a worker sends. Each has its own parts and no others, since the log of a run is read by which parts a line has. */
export function workerLine(text: string): Line | null {
  let said: unknown;
  try {
    said = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof said !== "object" || said === null) return null;
  const [[part, value] = [], ...more] = Object.entries(said);
  if (part === "code") return Number.isInteger(value) && more.every(([name, is]) => name === "overdue" && is === true) ? (said as Line) : null;
  return ["out", "err", "failed", "unstarted"].includes(part!) && typeof value === "string" && more.length === 0 ? (said as Line) : null;
}

/**
 * The lines in what `from` sends, as they come, each as its text and with how many bytes it took. It throws when the connection breaks.
 * A line of more than `most` bytes is too long. When its end hasn't come by then, it is given at once, as far as it came, and nothing after that is given or kept.
 */
export async function* textsFrom(from: AsyncIterable<Buffer>, most = Infinity): AsyncGenerator<{ text: string; size: number; isTooLong: boolean }> {
  let part = "";
  let isCut = false;
  for await (const chunk of from) {
    if (isCut) continue;
    const lines = (part + chunk.toString("latin1")).split("\n"); // Each byte is a character of its own, so that none is cut in two.
    part = lines.pop()!;
    for (const line of lines) yield { text: Buffer.from(line, "latin1").toString(), size: line.length + 1, isTooLong: line.length > most };
    if (part.length <= most) continue;
    yield { text: Buffer.from(part, "latin1").toString(), size: part.length, isTooLong: true };
    [part, isCut] = ["", true];
  }
}

/** Those lines as the dispatcher sends them. It throws for one that isn't JSON too, so it isn't for what a worker sends. */
export async function* linesFrom(from: AsyncIterable<Buffer>): AsyncGenerator<{ line: Line; size: number }> {
  for await (const { text, size } of textsFrom(from)) yield { line: JSON.parse(text) as Line, size };
}
