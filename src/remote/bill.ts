// What the tool get_aws_bill of hive remote gives: what AWS billed on each of the last
// days, how much of it was for EC2, and how much for the machines that hive rented but
// not their disks, which don't have hive's tag, as AWS Cost Explorer has them. Each
// request there costs a cent, so the tool asks for every day that it can give at once,
// and keeps the answer for some hours in a file that only the user can read. It changes
// nothing at AWS.

import { HiveError } from "../error.ts";
import { read, save } from "../files.ts";
import { AwsError, UnreadableAnswer, aws } from "../runner/aws.ts";
import { remoteFile } from "./files.ts";
import type { Hidden } from "./texts.ts";
import { ToolFailed, hiding, ownTokens, reason, shown } from "./texts.ts";

/** The most days that the tool gives, which is how many it asks for each time. */
export const MOST_DAYS = 30;

/** How long a kept bill is given before AWS is asked again, in milliseconds. */
const KEPT_FOR = 3 * 60 * 60_000;

/** How long aws has to answer each request, in milliseconds. */
const LIMIT = 15_000;

const DAY = 24 * 60 * 60_000;

/** The most services that are given. */
const MOST_SERVICES = 10;

/** The tag that hive gives each machine in its launch, but not the machine's disk. */
const TAG = "hive-rent";

/** The services that AWS bills EC2 as: the machines, and their disks and data transfer among others. */
const EC2 = ["Amazon Elastic Compute Cloud - Compute", "EC2 - Other"];

/** A day as it is kept, with its costs in dollars as AWS gave them, not rounded. */
interface KeptDay {
  /** By UTC, as in 2026-12-30. */
  day: string;
  estimated: boolean;
  services: [service: string, cost: number][];
  /** What the rented machines cost without their disks, or null when the tag wasn't active. */
  rented: number | null;
}

/** The bill as it is kept, with MOST_DAYS days, the oldest first. */
interface Kept {
  /** When AWS was asked, in UTC. */
  asked: string;
  tag_active: boolean;
  days: KeptDay[];
}

/** What the account, EC2 and the rented machines without their disks cost, in dollars. */
interface Costs {
  account: number;
  ec2: number;
  rented: number | null;
}

/** What the tool gives. */
interface Bill {
  asked: string;
  tag_active: boolean;
  days: ({ day: string } & Costs & { estimated: boolean })[];
  sums: Costs;
  services: { service: string; cost: number }[];
}

/** What AWS billed on the last `count` days that had ended when it was asked. Throws a ToolFailed when it can't be asked or refuses, or when hive can't read what is to be kept out of the answer, and another error when the kept bill can't be read or the new one can't be saved. */
export async function getAwsBill(count = 7): Promise<Bill> {
  const hidden: Hidden = { ...hiding(ownTokens(), []), more: unnamed };
  const { asked, tag_active, days } = keptBill() ?? (await newBill().catch((error: unknown) => {
    if (!(error instanceof HiveError)) throw error;
    const why = reason(whyOf(error), hidden);
    throw new ToolFailed(`hive couldn't read the bill at AWS. ${why}${why.endsWith(".") ? "" : "."}`);
  }));
  const given = days.slice(-count);
  const services = [...byService(given)].sort(([a, its], [b, others]) => others - its || a.localeCompare(b, "en"));
  return {
    asked,
    tag_active,
    days: given.map((one) => ({ day: one.day, ...costsOf([one]), estimated: one.estimated })),
    sums: costsOf(given),
    services: services.slice(0, MOST_SERVICES).map(([service, cost]) => ({ service: shown(service, hidden), cost: inCents(cost) })),
  };
}

/** Why the bill couldn't be read. The message of an AwsError also says how to put that right at this computer, so it isn't given. */
function whyOf(error: HiveError): string {
  if (!(error instanceof AwsError)) return error.message;
  return error.isInterrupted ? "aws was stopped before it answered" : error.said; // A Ctrl-C that stops hive remote reaches aws too, which may then say nothing.
}

/** The text without an ARN, an account's id or the id of an access key, which AWS names when it refuses. Each is found inside a longer name too, such as that of a profile, as in 123456789012_AdministratorAccess. */
function unnamed(text: string): string {
  return text
    .replace(/arn:aws[\w-]*:[^\s"'<>()]*[^\s"'<>().,;:]/g, "<arn>") // First, since an ARN has the account's id.
    .replace(/(?<!\d)\d{12}(?!\d)/g, "<account>")
    .replace(/(?:AKIA|ASIA)[A-Z0-9]{12,}/g, "<key>");
}

/** The cost in dollars with 2 places after the point. */
const inCents = (cost: number) => Number(cost.toFixed(2));

/** What each service cost in those days. */
function byService(days: KeptDay[]): Map<string, number> {
  const sums = new Map<string, number>();
  for (const [service, cost] of days.flatMap(({ services }) => services)) sums.set(service, (sums.get(service) ?? 0) + cost);
  return sums;
}

/** What those days cost, each rounded only once it is summed. */
function costsOf(days: KeptDay[]): Costs {
  const services = [...byService(days)];
  const sum = (costs: number[]) => inCents(costs.reduce((all, cost) => all + cost, 0));
  const rented = days.flatMap((one) => one.rented ?? []);
  return {
    account: sum(services.map(([, cost]) => cost)),
    ec2: sum(services.flatMap(([service, cost]) => (EC2.includes(service) ? [cost] : []))),
    rented: rented.length === days.length ? sum(rented) : null,
  };
}

/** The bill that is kept, or null when there is none, when AWS was asked for it KEPT_FOR ago or longer, and when the file has something else. It throws when the file can't be read. */
function keptBill(): Kept | null {
  const text = read(remoteFile("bill.json"));
  if (text === null) return null;
  let kept: Partial<Kept> | null;
  try {
    kept = JSON.parse(text) as Partial<Kept> | null;
  } catch {
    return null;
  }
  const age = Date.now() - Date.parse(String(kept?.asked));
  const isWhole = typeof kept?.tag_active === "boolean" && Array.isArray(kept.days) && kept.days.length === MOST_DAYS && kept.days.every(isKeptDay);
  return isWhole && age >= 0 && age < KEPT_FOR ? (kept as Kept) : null;
}

/** Whether it is a day as it is kept, which one of another hive may not be. */
function isKeptDay(one: unknown): one is KeptDay {
  const { day, estimated, services, rented } = Object(one) as Partial<Record<keyof KeptDay, unknown>>;
  const areCosts = Array.isArray(services) && services.every((service) => Array.isArray(service) && typeof service[0] === "string" && typeof service[1] === "number");
  return areCosts && typeof day === "string" && typeof estimated === "boolean" && (rented === null || typeof rented === "number");
}

/** The bill that AWS is being asked for, or null while it isn't. */
let asking: Promise<Kept> | null = null;

/** Asks AWS for the bill and keeps it. A call while another one asks waits for the same answer, since each request costs. */
function newBill(): Promise<Kept> {
  asking ??= askBill().finally(() => (asking = null));
  return asking;
}

/** Asks AWS for the last MOST_DAYS days that have ended, by UTC, and keeps the answer once it is whole. Throws a HiveError as aws does, and an UnreadableAnswer when an answer isn't what was asked for. */
async function askBill(): Promise<Kept> {
  const asked = new Date().toISOString();
  const end = asked.slice(0, 10);
  const days = Array.from({ length: MOST_DAYS }, (_, i) => new Date(Date.parse(end) - (MOST_DAYS - i) * DAY).toISOString().slice(0, 10));
  const tags = listIn<{ TagKey?: string; Status?: string }>(await aws(["ce", "list-cost-allocation-tags", "--tag-keys", TAG], LIMIT), "CostAllocationTags");
  const tag_active = tags.some(({ TagKey, Status }) => TagKey === TAG && Status === "Active");
  const period = `Start=${days[0]},End=${end}`;
  const services = await costsIn(period, ["--group-by", "Type=DIMENSION,Key=SERVICE"]);
  const rented = tag_active ? await costsIn(period, ["--filter", JSON.stringify({ Tags: { Key: TAG, Values: ["yes"] } })]) : null;
  const kept: Kept = {
    asked,
    tag_active,
    days: days.map((day) => {
      const parts = ofDay(services, day);
      return {
        day,
        estimated: parts.some(({ Estimated }) => Estimated === true),
        services: parts.flatMap((part) => listIn<Group>(part, "Groups")).map(({ Keys, Metrics }) => [nameIn(Keys), amountOf(Metrics)]),
        rented: rented === null ? null : amountOf(ofDay(rented, day)[0]!.Total),
      };
    }),
  };
  save(remoteFile("bill.json"), `${JSON.stringify(kept)}\n`);
  return kept;
}

/** The costs that AWS gives of something. */
interface Metrics {
  UnblendedCost?: { Amount?: string };
}

/** What a service cost on a day. */
interface Group {
  Keys?: string[];
  Metrics?: Metrics;
}

/** A day as AWS gives it. With --group-by, its costs are in Groups, and otherwise in Total. */
interface CostDay {
  TimePeriod?: { Start?: string };
  Total?: Metrics;
  Groups?: Group[];
  Estimated?: boolean;
}

/** The objects in the list called `name` of what aws answered. Throws an UnreadableAnswer when it has no such list, or something else in it. */
function listIn<One extends object>(answer: unknown, name: string): One[] {
  const list = (Object(answer) as Record<string, unknown>)[name];
  if (!Array.isArray(list) || !list.every((one) => typeof one === "object" && one !== null)) throw notTheBill();
  return list as One[];
}

/** The costs of each day in that period, as AWS gives them with the arguments `how`. They are of every page, so a day that AWS split is there twice, each time with other groups. */
async function costsIn(period: string, how: string[]): Promise<CostDay[]> {
  const days: CostDay[] = [];
  let next: string[] = [];
  do {
    const page = await aws(["ce", "get-cost-and-usage", "--time-period", period, "--granularity", "DAILY", "--metrics", "UnblendedCost", ...how, ...next], LIMIT);
    days.push(...listIn<CostDay>(page, "ResultsByTime"));
    const { NextPageToken } = page as { NextPageToken?: string };
    next = NextPageToken ? ["--next-page-token", NextPageToken] : [];
  } while (next.length > 0);
  return days;
}

/** That day, in as many parts as pages have some of it. Throws an UnreadableAnswer when AWS didn't give it. */
function ofDay(all: CostDay[], day: string): CostDay[] {
  const parts = all.filter(({ TimePeriod }) => TimePeriod?.Start === day);
  if (parts.length === 0) throw notTheBill();
  return parts;
}

/** The name of the service that a group is of. Throws an UnreadableAnswer when it has none. */
function nameIn(keys: string[] | undefined): string {
  const name = keys?.[0];
  if (typeof name !== "string") throw notTheBill();
  return name;
}

/** The cost as a number. Throws an UnreadableAnswer when it is none. */
function amountOf(metrics: Metrics | undefined): number {
  const amount = Number.parseFloat(metrics?.UnblendedCost?.Amount ?? "");
  if (!Number.isFinite(amount)) throw notTheBill();
  return amount;
}

const notTheBill = () => new UnreadableAnswer("hive can't read what aws answered, since it isn't the bill that hive asked for.");
