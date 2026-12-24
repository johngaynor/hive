// The local services that a repo's cards need, as its hive.yaml names them
// from hive's own catalog, and the Compose file that hive would run for them.
// A repo picks a recipe and fills in its specifics. hive owns the rest: the
// image, the healthcheck, and the host ports, which a repo can never set, so
// that Docker picks each one and no two cards' ports can clash. Each is
// published on 127.0.0.1, and on this Mac's tailnet address when it has one,
// never on every network.

import { spawnSync } from "node:child_process";
import { constants, existsSync, lstatSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { BlockList, isIP, isIPv6 } from "node:net";
import { homedir, networkInterfaces, totalmem } from "node:os";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { stringify } from "yaml";
import { trialAt } from "../bench/folder.ts";
import { HiveError } from "../error.ts";
import { HOST, addressFile } from "../runner/reach.ts";
import type { StepServices } from "../factory/factory.ts";
import { hiveFolder, save } from "../files.ts";
import { ignoreFile } from "../git/git.ts";
import { isGoing, thisProcess } from "../lock.ts";
import { nth } from "../plain.ts";
import { clearServicesWait, noteServicesWait } from "./wait.ts";
import { clearApp, noteApp } from "./app.ts";
import type { AppUrl } from "./app.ts";

/** The recipes that hive knows how to run. */
export const RECIPES = ["postgres", "redis", "command"] as const;

type Recipe = (typeof RECIPES)[number];

/** A database or cache, run from its own image. */
interface DataService {
  recipe: "postgres" | "redis";
  /** The image's tag, when the repo names one. */
  version?: string;
  /** Variables set in its container, over the recipe's own. */
  env: Record<string, string>;
}

/** A command of the repo's, such as its app, run in a Node image with the checkout as its folder. */
interface CommandService {
  recipe: "command";
  command: string;
  /** The port that it listens on in its container. Docker picks the host's. */
  port: number;
  /** The URL path that answers once it is up, such as /health. */
  health: string;
  env: Record<string, string>;
  /** What runs first, such as to install, migrate or seed. */
  setup?: string;
  /** The services that have to be healthy before it starts. */
  depends_on: string[];
}

type Service = DataService | CommandService;

/** The services by their names, empty when a repo names none. */
export type Services = Record<string, Service>;

/** What hive knows of each recipe. */
const CATALOG = {
  postgres: { data: true, keys: ["version", "env"], image: "postgres", version: "17", port: 5432, env: { POSTGRES_PASSWORD: "postgres" }, test: ["CMD", "pg_isready", "-h", "localhost"] },
  redis: { data: true, keys: ["version", "env"], image: "redis", version: "7", port: 6379, env: {}, test: ["CMD", "redis-cli", "ping"] },
  command: { data: false, keys: ["command", "port", "health", "env", "setup", "depends_on"], image: "node:22" },
} as const;

/** Whether services of the recipe hold data, such as a database, rather than run the repo's own code. */
export function isData(recipe: Recipe): boolean {
  return CATALOG[recipe].data;
}

/** How often a healthcheck asks, how long it waits, and how many times it may fail in a row. */
const HEALTH = { interval: "2s", timeout: "5s", retries: 30 };

/** How long a command service may take before its failed checks count, since its setup may install first. */
const COMMAND_START = "5m";

const NAMES = RECIPES.join(", ").replace(/, (\w+)$/, " and $1");

function isMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/** The services that `value`, hive.yaml's services, names, with each problem that it has pushed onto `problems`. */
export function parseServices(value: unknown, problems: string[]): Services {
  const services: Services = {};
  if (value === undefined) return services;
  if (!isMapping(value)) {
    problems.push(`services has to name each service on a line of its own, with its recipe, not ${JSON.stringify(value)}`);
    return services;
  }
  const names = Object.keys(value);
  for (const [name, entry] of Object.entries(value)) {
    const service = parseService(name, entry, names, problems);
    if (service !== null) services[name] = service;
  }
  for (const cycle of cyclesIn(services)) problems.push(`services: depends_on makes a cycle: ${cycle.join(" → ")}`);
  return services;
}

/** The service that `entry` is, or null when it has a problem, which it has pushed onto `problems`. */
function parseService(name: string, entry: unknown, names: string[], problems: string[]): Service | null {
  const before = problems.length;
  const say = (problem: string) => problems.push(`services ${name}: ${problem}`);
  if (!isMapping(entry)) {
    say(`it has to name its recipe, ${RECIPES.join(", ")}, and what it needs, each on a line of its own, not ${JSON.stringify(entry)}`);
    return null;
  }
  const { recipe, ...rest } = entry;
  if (recipe === undefined) {
    say(`it needs a recipe: ${RECIPES.join(", ")}`);
    return null;
  }
  if (typeof recipe !== "string" || !(RECIPES as readonly string[]).includes(recipe)) {
    say(`hive doesn't know the recipe ${typeof recipe === "string" ? recipe : JSON.stringify(recipe)}, only ${NAMES}`);
    return null;
  }
  const known: readonly string[] = CATALOG[recipe as Recipe].keys;
  for (const key of Object.keys(rest)) {
    if (!known.includes(key)) say(`hive doesn't know the key ${key} for the recipe ${recipe}, only recipe, ${known.join(", ").replace(/, (\w+)$/, " and $1")}`);
  }
  const env = parseEnv(rest.env, say);
  if (recipe === "postgres" || recipe === "redis") {
    const { version } = rest;
    const isVersion = (typeof version === "string" && /^[\w][\w.-]*$/.test(version)) || (typeof version === "number" && Number.isInteger(version) && version >= 0);
    if (version !== undefined && !isVersion) say(`version has to be an image tag in quotes, such as "16.4", or a whole number, not ${JSON.stringify(version)}`);
    if (problems.length > before) return null;
    return { recipe, ...(version === undefined ? {} : { version: String(version) }), env };
  }
  const { command, port, health, setup, depends_on: needs } = rest;
  if (command === undefined) say("it needs a command, which runs it");
  else if (!isText(command)) say(`command has to be the command that runs it, as text, not ${JSON.stringify(command)}`);
  if (port === undefined) say("it needs a port, which it listens on");
  else if (typeof port === "string" && port.includes(":")) say(`port ${JSON.stringify(port)} sets a port on the host, which a repo never can. Write only the port in its container, such as port: 3000, and Docker picks the host's`);
  else if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) say(`port has to be a whole number from 1 to 65535, not ${JSON.stringify(port)}`);
  if (health === undefined) say("it needs a health path, which answers once it is up, such as /health");
  else if (typeof health !== "string" || !/^\/\S*$/.test(health)) say(`health has to be a URL path that starts with /, such as /health, not ${JSON.stringify(health)}`);
  if (setup !== undefined && !isText(setup)) say(`setup has to be a command, as text, not ${JSON.stringify(setup)}`);
  const depends: string[] = [];
  if (needs !== undefined && !Array.isArray(needs)) say(`depends_on has to be a list of the services that it waits for, not ${JSON.stringify(needs)}`);
  for (const other of Array.isArray(needs) ? (needs as unknown[]) : []) {
    if (typeof other !== "string" || !names.includes(other)) say(`depends_on names ${typeof other === "string" ? other : JSON.stringify(other)}, which isn't a service in services`);
    else if (!depends.includes(other)) depends.push(other);
  }
  if (problems.length > before) return null;
  return { recipe: "command", command: command as string, port: port as number, health: health as string, env, ...(setup === undefined ? {} : { setup: setup as string }), depends_on: depends };
}

/** The variables that `value` sets, each as text, or none, with each problem said. */
function parseEnv(value: unknown, say: (problem: string) => void): Record<string, string> {
  const env: Record<string, string> = {};
  if (value === undefined) return env;
  if (!isMapping(value)) {
    say(`env has to name each variable on a line of its own, with its value, not ${JSON.stringify(value)}`);
    return env;
  }
  for (const [name, one] of Object.entries(value)) {
    if (["string", "number", "boolean"].includes(typeof one)) env[name] = String(one);
    else say(`env ${name} has to be text, a number, or true or false, not ${JSON.stringify(one)}`);
  }
  return env;
}

/** Each cycle that depends_on makes, as the names along it, back to the first. */
function cyclesIn(services: Services): string[][] {
  const cycles: string[][] = [];
  const done = new Set<string>();
  const walk = (name: string, path: string[]) => {
    const at = path.indexOf(name);
    if (at !== -1) {
      cycles.push([...path.slice(at), name]);
      return;
    }
    if (done.has(name)) return;
    const service = services[name];
    for (const other of service?.recipe === "command" ? service.depends_on : []) walk(other, [...path, name]);
    done.add(name);
  };
  for (const name of Object.keys(services)) walk(name, []);
  return cycles;
}

/** A line for each service: its name, recipe, port, health path and what it depends on. */
export function serviceLines(services: Services): string[] {
  return Object.entries(services).map(([name, service]) => {
    if (service.recipe !== "command") return `${name}: ${service.recipe} ${service.version ?? CATALOG[service.recipe].version}, port ${CATALOG[service.recipe].port}`;
    const needs = service.depends_on.length === 0 ? "" : `, depends on ${service.depends_on.join(", ")}`;
    return `${name}: command, port ${service.port}, health ${service.health}${needs}`;
  });
}

/** Text that Compose takes as it is, since it reads a $ as the start of a variable. */
function literal(text: string): string {
  return text.replaceAll("$", "$$$$");
}

function literalEnv(env: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(env).map(([name, value]) => [name, literal(value)]));
}

/** The one address that each service is always published on, so that this Mac alone reaches it. */
const LOOPBACK = HOST;

/**
 * The addresses that the services are published on: 127.0.0.1, and the
 * address in ~/.hive/address when that is an IP address that this Mac has now,
 * such as its Tailscale address. When the file names another, `why` says why it
 * was left out. It never throws, since the dispatcher's file mustn't keep a
 * card's services from coming up.
 */
export function serviceAddresses(): { hosts: string[]; why?: string } {
  const hosts = [LOOPBACK];
  const file = `~/.hive/${path.basename(addressFile())}`;
  const alone = `The services are on ${LOOPBACK} alone.`;
  let address: string;
  try {
    address = readFileSync(addressFile(), "utf8").trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { hosts };
    return { hosts, why: `${file} can't be read: ${(error as Error).message}. ${alone}` };
  }
  if (address === "") return { hosts };
  if (isIP(address) === 0) return { hosts, why: `${file} holds ${JSON.stringify(address)}, which is no IP address. ${alone}` };
  if (isAmong(address, [LOOPBACK])) return { hosts };
  const own = Object.values(networkInterfaces()).flatMap((all) => (all ?? []).map((one) => one.address.replace(/%.*$/, "")));
  if (!isAmong(address, own)) return { hosts, why: `${file} names ${address}, which this Mac doesn't have now. If it is a Tailscale address, see that Tailscale is on. ${alone}` };
  return { hosts: [...hosts, address] };
}

/** Whether an IP address is one of those, in whatever way it is written, such as 0:0:0:0:0:0:0:1 for ::1. */
function isAmong(address: string, those: string[]): boolean {
  const family = (one: string) => (isIPv6(one) ? "ipv6" : "ipv4");
  const list = new BlockList();
  for (const one of those.filter((one) => isIP(one) !== 0)) list.addAddress(one, family(one));
  return list.check(address, family(address));
}

/**
 * The names in capitals and small letters that lead to the .git of `checkout`,
 * .git first. On a disk that ignores capitals, as a Mac's does by default, that
 * is every one of them, while the container's Linux takes each for a name of its
 * own, which a mount over .git alone leaves writable. One that isn't there, or is
 * another file, is left out, since Docker fails on a mount with no source.
 */
function gitNames(checkout: string): string[] {
  const at = (name: string) => lstatSync(path.join(checkout, name), { bigint: true, throwIfNoEntry: false });
  const git = at(".git");
  const others = [".giT", ".gIt", ".gIT", ".Git", ".GiT", ".GIt", ".GIT"].filter((name) => {
    const other = at(name);
    return git !== undefined && other !== undefined && other.ino === git.ino && other.dev === git.dev;
  });
  return [".git", ...others];
}

/** The Compose file that runs the services, with the command services in `checkout`, where its .git is mounted read-only under each of its `gitNames`. A command service's port is published on each of `hosts`, and a data service's, such as Postgres with its known password, on `LOOPBACK` alone, so that no other device can reach it. Each host port is left to Docker. */
export function composeFile(services: Services, checkout: string, hosts: string[]): string {
  // So that hive can tell which checkout a stack is for, also once the run that brought it up is gone.
  const labels = { [WORKTREE_LABEL]: literal(checkout) };
  // Compose's long form, since its short one can't hold an IPv6 address.
  const ports = (target: number, on: string[]) => on.map((host) => ({ target, host_ip: host }));
  const all = Object.fromEntries(
    Object.entries(services).map(([name, service]) => {
      if (service.recipe !== "command") {
        const recipe = CATALOG[service.recipe];
        const env = literalEnv({ ...recipe.env, ...service.env });
        return [
          name,
          {
            image: `${recipe.image}:${service.version ?? recipe.version}`,
            ...(Object.keys(env).length === 0 ? {} : { environment: env }),
            ports: ports(recipe.port, [LOOPBACK]),
            healthcheck: { test: [...recipe.test], ...HEALTH },
            labels: { ...labels }, // A copy each, which the file shows in full, not as an alias of the first.
          },
        ];
      }
      const run = service.setup === undefined ? service.command : `${service.setup} && ${service.command}`;
      const url = `http://localhost:${service.port}${service.health}`;
      const check = `fetch(${JSON.stringify(url)}).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))`;
      return [
        name,
        {
          image: CATALOG.command.image,
          working_dir: "/app",
          volumes: [
            { type: "bind", source: literal(checkout), target: "/app" },
            // Else code in the container could have .git lead to a git folder of its own, whose config has hive's git run a program on the host.
            ...gitNames(checkout).map((git) => ({ type: "bind", source: literal(path.join(checkout, git)), target: `/app/${git}`, read_only: true })),
          ],
          command: ["sh", "-c", literal(run)],
          ...(Object.keys(service.env).length === 0 ? {} : { environment: literalEnv(service.env) }),
          ports: ports(service.port, hosts),
          ...(service.depends_on.length === 0 ? {} : { depends_on: Object.fromEntries(service.depends_on.map((other) => [other, { condition: "service_healthy" }])) }),
          healthcheck: { test: ["CMD", "node", "-e", check], ...HEALTH, start_period: COMMAND_START },
          labels: { ...labels },
        },
      ];
    }),
  );
  return stringify({ services: all });
}

/** The label on each of a card's containers that says which worktree they are for. */
const WORKTREE_LABEL = "hive.worktree";

/** The file in a card's worktree with the host and port of each service that is up for it, which git leaves alone. */
const SERVICES_FILE = ".hive-services.env";

/** A service that is up for a card, and where it is reached from the Mac. */
interface ServiceUp {
  name: string;
  recipe: Recipe;
  host: string;
  port: number;
  /** Where a command service, such as the repo's app, is reached on this Mac's tailnet address, when it is published on one. */
  url?: string;
}

/**
 * The Compose project of the card in `folder`, named by its worktree's folder,
 * so that no two cards share one. All trials of a task have worktrees of the
 * same name, so that of a benchmark's trial is named by the trial and its
 * benchmark, with only what Compose takes in a name.
 */
function projectOf(folder: string): string {
  const trial = trialAt(folder);
  if (trial === null) return `hive-${path.basename(folder)}`;
  return `hive-bench-${trial.id}-${trial.name}`.toLowerCase().replace(/[^a-z0-9_-]/g, "-");
}

/**
 * The names of the services that a step that wants `wanted` needs, in the
 * order that hive.yaml has them, with each that one of them depends on. None
 * when the repo has none. Throws a HiveError when `wanted` names a service that
 * the repo doesn't have.
 */
export function wantedServices(services: Services, wanted: StepServices): string[] {
  const names = Object.keys(services);
  if (wanted === "none") return [];
  if (typeof wanted !== "string") {
    const missing = wanted.filter((name) => !names.includes(name));
    if (missing.length > 0) {
      const has = names.length === 0 ? "names none" : `names only ${names.join(", ")}`;
      throw new HiveError(`This step needs the service${missing.length === 1 ? "" : "s"} ${missing.join(", ")}, which the repo's hive.yaml doesn't name. It ${has}.`);
    }
  }
  const asked = wanted === "all" ? names : wanted === "data" ? names.filter((name) => isData(services[name]!.recipe)) : wanted;
  const needed = new Set<string>();
  const add = (name: string) => {
    if (needed.has(name)) return;
    needed.add(name);
    const service = services[name]!;
    if (service.recipe === "command") service.depends_on.forEach(add);
  };
  asked.forEach(add);
  return names.filter((name) => needed.has(name));
}

/** Whether one of the services called `names` runs a command of the repo's, such as its app. */
export function hasApp(services: Services, names: string[]): boolean {
  return names.some((name) => services[name]!.recipe === "command");
}

/** Writes where each service is to SERVICES_FILE in `folder`. What runs in the worktree could make it a link to a file of the user's. So whatever is there goes, and wx follows no link. */
function writeAddresses(folder: string, addresses: ServiceUp[]): void {
  const file = path.join(folder, SERVICES_FILE);
  rmSync(file, { force: true });
  writeFileSync(file, addresses.map(({ name, host, port }) => `${envName(name)}_HOST=${host}\n${envName(name)}_PORT=${port}\n`).join(""), { flag: "wx" });
}

/** Throws a HiveError when there is a folder at SERVICES_FILE in `folder`, since what it holds may be someone's, so hive neither removes it nor can write its file there. */
function refuseFolder(folder: string): void {
  if (!lstatSync(path.join(folder, SERVICES_FILE), { throwIfNoEntry: false })?.isDirectory()) return;
  throw new HiveError(`${SERVICES_FILE} in ${folder} is a folder, and hive writes a file there that says where the services are. Remove the folder.`);
}

/** Removes SERVICES_FILE in `folder`. It never throws, and leaves a folder there, which servicesFor says to remove. */
function dropAddresses(folder: string): void {
  try {
    rmSync(path.join(folder, SERVICES_FILE), { force: true });
  } catch {
    // A folder, or a worktree that can't be written to.
  }
}

/** What is up for each worktree that this hive brought services up in. */
const upIn = new Map<string, { names: string[]; addresses: ServiceUp[] }>();

/** What this hive has up for the card in `folder`, when that is the services called `names` and no others. */
function upAlready(folder: string, names: string[]): { addresses: ServiceUp[] } | undefined {
  const now = upIn.get(folder);
  return now?.names.join("\n") === names.join("\n") ? now : undefined;
}

/** Brings down what is up for the card in `folder`, unless that is the services called `names`, and brings none up. */
export function keepOnly(folder: string, names: string[]): void {
  if (upAlready(folder, names) === undefined) servicesDown(folder);
}

/**
 * Has the services called `names` up for the card in `folder`, and only those,
 * and gives where each is. Those that are up already, as for the step before,
 * are left as they are, and so is SERVICES_FILE while it is a plain file. When it
 * is gone since, or a link was made there, it is written again. Another set is
 * brought down first, and none brings all down. Throws a HiveError when a folder
 * is at SERVICES_FILE, and one with Docker's reason when they don't come up
 * healthy, each once it has brought down what it brought up itself.
 */
export function servicesFor(folder: string, services: Services, names: string[]): ServiceUp[] {
  const now = upAlready(folder, names);
  if (now !== undefined) {
    refuseFolder(folder);
    if (!lstatSync(path.join(folder, SERVICES_FILE), { throwIfNoEntry: false })?.isFile()) writeAddresses(folder, now.addresses);
    return now.addresses;
  }
  servicesDown(folder);
  if (names.length === 0) return [];
  refuseFolder(folder); // Before Docker starts anything.
  const project = projectOf(folder);
  const { hosts, why } = serviceAddresses();
  if (why !== undefined) console.error(why);
  const compose = composeFile(services, folder, hosts);
  const failed = (what: string, why: string) => {
    docker(folder, ["compose", "-p", project, "down", "-v"]);
    return new HiveError(`The services ${names.join(", ")} ${what}:\n${why}`);
  };
  const up = docker(folder, ["compose", "-p", project, "-f", "-", "up", "--wait", ...names], compose);
  if (!up.ok) throw failed("didn't come up healthy", up.said);
  // Docker picks a port for each address, and `docker compose port` says only one of them, in no fixed order.
  const listed = docker(folder, ["compose", "-p", project, "ps", "--format", "json"]);
  if (!listed.ok) throw failed("came up, but Docker didn't say the port of each", listed.said || "It said nothing.");
  const portOf = publishedPorts(listed.said);
  const tailnet = hosts.find((host) => host !== LOOPBACK);
  const addresses: ServiceUp[] = [];
  for (const name of names) {
    const service = services[name]!;
    const inside = service.recipe === "command" ? service.port : CATALOG[service.recipe].port;
    const port = portOf(name, inside);
    if (port === undefined) throw failed("came up, but Docker didn't say the port of each", `It said nothing of ${name} on ${LOOPBACK}:\n${listed.said}`);
    // Only a command service, such as the app, is for the human to open from another device.
    const outside = service.recipe === "command" && tailnet !== undefined ? portOf(name, inside, tailnet) : undefined;
    addresses.push({ name, recipe: service.recipe, host: LOOPBACK, port, ...(outside === undefined ? {} : { url: `http://${isIPv6(tailnet!) ? `[${tailnet}]` : tailnet}:${outside}` }) });
  }
  ignoreFile(folder, SERVICES_FILE); // With it showing as a change, a merged card's worktree couldn't be removed.
  try {
    refuseFolder(folder); // A service's container can have made one as it came up.
    writeAddresses(folder, addresses);
  } catch (error) {
    docker(folder, ["compose", "-p", project, "down", "-v"]);
    throw error;
  }
  noteApp(folder, appsOf(addresses));
  upIn.set(folder, { names, addresses });
  return addresses;
}

/** A container as `docker compose ps --format json` says it, with only what hive reads. */
interface Listed {
  Service?: string;
  Publishers?: { URL?: string; TargetPort?: number; PublishedPort?: number }[] | null;
}

/**
 * What finds the port on `host`, 127.0.0.1 unless it says another, that Docker
 * published a service's port in its container on, from what `docker compose ps
 * --format json` said, which some versions of Compose print as an object a
 * line, and others as an array. It finds none where Docker said none, or said
 * something it can't read.
 */
export function publishedPorts(said: string): (name: string, inside: number, host?: string) => number | undefined {
  const all: Listed[] = [];
  const take = (text: string) => {
    try {
      const value = JSON.parse(text) as unknown;
      for (const one of Array.isArray(value) ? value : [value]) if (typeof one === "object" && one !== null) all.push(one as Listed);
    } catch {
      // Not JSON, so nothing that it says counts.
    }
  };
  if (said.trimStart().startsWith("[")) take(said);
  else for (const line of said.split("\n")) if (line.trim() !== "") take(line);
  return (name, inside, host = LOOPBACK) => {
    const isHost = (url: string | undefined) => url === host || (url !== undefined && isIP(url) !== 0 && isIP(host) !== 0 && isAmong(url, [host]));
    for (const one of all.filter((one) => one.Service === name)) {
      const found = (one.Publishers ?? []).find((publisher) => publisher.TargetPort === inside && isHost(publisher.URL) && typeof publisher.PublishedPort === "number" && publisher.PublishedPort > 0);
      if (found !== undefined) return found.PublishedPort;
    }
    return undefined;
  };
}

/**
 * Brings down the services that are up for the card in `folder`, with their
 * volumes, and removes the file that says where they are, and the note of
 * where the app is on the tailnet. It runs no Docker
 * when none are, which that file shows, also of a hive that has ended since.
 * It never throws, and keeps the file when Docker fails, so that a later try
 * still knows to bring them down. Gives Docker's reason then, with the command
 * that does it by hand, and null when none are up any more.
 */
export function servicesDown(folder: string): { why: string; command: string } | null {
  if (!upIn.has(folder) && !existsSync(path.join(folder, SERVICES_FILE))) return null;
  const args = ["compose", "-p", projectOf(folder), "down", "-v"];
  const down = docker(folder, args);
  if (!down.ok) return { why: down.said || "Docker said nothing of why.", command: `docker ${args.join(" ")}` };
  upIn.delete(folder);
  dropAddresses(folder);
  dropApp(folder);
  return null;
}

/** Takes away the note of where the app is on the tailnet, for the card in `folder`. It never throws, as when the worktree is gone, which takes the note with it. */
function dropApp(folder: string): void {
  try {
    clearApp(folder);
  } catch {
    // No git folder, and so no note.
  }
}

/** The file in ~/.hive that sets how many cards on this Mac may have their services up at once. */
const SLOTS_FILE = "service-slots";

/** A gigabyte, as hw.memsize counts it. */
const GB = 1024 ** 3;

/** How full this Mac's memory is, as macOS says. */
type Pressure = "normal" | "warning" | "critical";

const PRESSURE: Record<string, Pressure> = { 1: "normal", 2: "warning", 4: "critical" };

/**
 * This Mac's memory, in bytes, and its pressure, as herdr/mods/hive/load.ts
 * reads them. sysctl comes from the PATH, with /usr/sbin last, as in
 * read-load.sh. When it can't say, the memory is what Node says, and the
 * pressure counts as normal, so that a Mac that can't be read waits for nothing.
 */
export function memoryHere(): { size: number; pressure: Pressure } {
  const run = spawnSync("sysctl", ["hw.memsize", "kern.memorystatus_vm_pressure_level"], { encoding: "utf8", env: { ...process.env, PATH: `${process.env.PATH}${path.delimiter}/usr/sbin` } });
  const said = run.stdout ?? "";
  const size = Number(/^hw\.memsize: (\d+)$/m.exec(said)?.[1] ?? totalmem());
  const level = /pressure_level: ([124])$/m.exec(said)?.[1];
  return { size, pressure: level === undefined ? "normal" : PRESSURE[level]! };
}

/** The service slots of a Mac with `size` bytes of memory when no file sets them: one for each 4 GB above 8 GB, and never fewer than 1. */
function defaultSlots(size: number): number {
  return Math.max(1, Math.floor((size / GB - 8) / 4));
}

/**
 * How many cards on this Mac may have their services up at once: the whole
 * number in ~/.hive/service-slots, or else the default for its memory. When the
 * file holds anything but a whole number above 0, `wrong` says so, and the
 * default counts.
 */
export function serviceSlots(size = memoryHere().size): { slots: number; wrong?: string } {
  const fallback = defaultSlots(size);
  let text: string;
  try {
    text = readFileSync(path.join(homedir(), ".hive", SLOTS_FILE), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { slots: fallback };
    throw error;
  }
  const held = text.trim();
  if (/^\d+$/.test(held) && Number(held) > 0) return { slots: Number(held) };
  const gb = Math.round(size / GB);
  return { slots: fallback, wrong: `~/.hive/${SLOTS_FILE} holds ${JSON.stringify(held)}, which isn't a whole number above 0, so hive takes ${fallback} service slot${fallback === 1 ? "" : "s"}, one for each 4 GB of this Mac's ${gb} GB above 8 GB, and never fewer than 1.` };
}

/** The folder in ~/.hive with a file for each card that waits for a service slot, or has one and is bringing its services up. */
const LINE = "services-line";

/** How often a card that waits looks again, in milliseconds. */
const LOOKS_EVERY = 1000;

/** A card in the line. */
interface InLine {
  /** Its file's name, which sorts by when it began to wait. */
  name: string;
  checkout: string;
  /** Whether it waits, or has its slot and is bringing its services up. */
  state: "waiting" | "starting";
}

/** How many cards this hive has put in the line, so that two of its own that join in the same millisecond have names of their own. */
let joined = 0;

/**
 * The worktrees that have a service stack up, by the label on their containers,
 * so that a card whose hive has crashed keeps none, once its containers are gone.
 * Null when Docker can't say.
 */
function stacksUp(folder: string): string[] | null {
  const listed = docker(folder, ["ps", "--filter", `label=${WORKTREE_LABEL}`, "--format", `{{.Label "${WORKTREE_LABEL}"}}`]);
  if (!listed.ok) return null;
  return [...new Set(listed.said.split("\n").filter((line) => line.trim() !== ""))];
}

/** Each card in the line, in the order that it began to wait. One whose hive has ended is taken out of it. */
function lineIn(folder: string): InLine[] {
  const all: InLine[] = [];
  for (const name of readdirSync(folder).filter((name) => /^\d+-\d+-\d+$/.test(name)).sort()) {
    const file = path.join(folder, name);
    try {
      const { by, checkout, state } = JSON.parse(readFileSync(file, "utf8")) as { by: string; checkout: string; state: InLine["state"] };
      if (isGoing(by)) all.push({ name, checkout, state });
      else rmSync(file, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; // Its card has just left the line.
    }
  }
  return all;
}

/**
 * Waits for a service slot for the card in `folder`, unless its stack is up
 * already, and gives back what frees the line once its services are up, or have
 * failed to come up. A card whose stack is up is in the line without waiting
 * until then, since bringing up other services takes its stack down first. Cards wait in the order that they began to, while every
 * slot is taken, by the stacks that are up and the cards that are bringing
 * theirs up, and while macOS says that memory pressure is at warning or worse.
 * While it waits, it notes where the card stands, for the watch and the Herdr
 * panel. It waits for nothing when Docker can't say what is up, since bringing
 * the services up then fails with why.
 *
 * Before the card first in line waits for a slot while every slot is taken and
 * pressure is normal, `free` is given the worktrees whose stacks are up, and
 * may bring one of them down. When it says that it did, the card looks again at
 * once, and so goes on without waiting.
 */
export async function takeSlot(folder: string, free?: (up: string[]) => boolean): Promise<() => void> {
  const stacks = upIn.has(folder) ? [folder] : stacksUp(folder);
  if (stacks === null) return () => {};
  const line = hiveFolder(LINE);
  const name = `${String(Date.now()).padStart(15, "0")}-${process.pid}-${++joined}`;
  const entry = path.join(line, name);
  const by = thisProcess();
  const write = (state: InLine["state"]) => save(entry, JSON.stringify({ by, checkout: folder, state }));
  const leave = () => rmSync(entry, { force: true });
  // Its stack has the slot already, as after the step before or a hive that was killed. Bringing up other services takes it down first, so it holds its place meanwhile, or the next in line would take the slot.
  if (stacks.includes(folder)) {
    write("starting");
    return leave;
  }
  write("waiting");
  try {
    let noted = "";
    let warned = false;
    for (let up: string[] | null = stacks; up !== null; up = stacksUp(folder)) {
      const { size, pressure } = memoryHere();
      const { slots, wrong } = serviceSlots(size);
      if (wrong !== undefined && !warned) console.error(wrong);
      warned = true;
      const others = lineIn(line).filter((one) => one.name !== name);
      const ahead = others.filter((one) => one.state === "waiting" && one.name < name).length;
      const taken = new Set([...up, ...others.filter((one) => one.state === "starting").map((one) => one.checkout)]);
      taken.delete(folder);
      const full = taken.size >= slots;
      if (ahead === 0 && !full && pressure === "normal") break;
      if (ahead === 0 && full && pressure === "normal" && free?.(up.filter((one) => one !== folder)) === true) continue;
      const doing = ahead > 0 || full ? `waiting for services, ${ahead === 0 ? "next" : nth(ahead + 1)} in line` : "waiting for services, memory pressure is high";
      if (doing !== noted) noteServicesWait(folder, doing);
      noted = doing;
      await setTimeout(LOOKS_EVERY);
    }
    write("starting");
  } catch (error) {
    leave();
    throw error;
  } finally {
    clearServicesWait(folder);
  }
  return leave;
}

/** A Compose project that hive brought up for a card, by its name, and the worktree that its containers are labelled with. */
export interface Stack {
  project: string;
  worktree: string;
}

/**
 * The Compose projects whose containers have hive's label, running or not,
 * since a stopped one still holds its volumes, each once, with its worktree.
 * Docker runs in `folder`. Gives Docker's reason instead when it can't be asked,
 * as when it isn't installed or isn't running. It never throws.
 */
export function hiveStacks(folder: string): Stack[] | { why: string } {
  const listed = docker(folder, ["ps", "-a", "--filter", `label=${WORKTREE_LABEL}`, "--format", `{{.Label "com.docker.compose.project"}}\t{{.Label "${WORKTREE_LABEL}"}}`]);
  if (!listed.ok) return { why: listed.said || "Docker said nothing of why." };
  const stacks = new Map<string, string>();
  for (const line of listed.said.split("\n")) {
    const [project = "", worktree = ""] = line.split("\t");
    if (project !== "" && worktree !== "" && !stacks.has(project)) stacks.set(project, worktree);
  }
  return [...stacks].map(([project, worktree]) => ({ project, worktree }));
}

/**
 * Brings down `stack`, with its volumes, with Docker run in `folder`, since its
 * worktree may be gone, and removes the file in the worktree that says where its
 * services were, and the note of where its app was on the tailnet. Gives Docker's reason when it fails, and null when it worked.
 * It never throws.
 */
export function stackDown(folder: string, { project, worktree }: Stack): string | null {
  const down = docker(folder, ["compose", "-p", project, "down", "-v"]);
  if (!down.ok) return down.said || "Docker said nothing of why.";
  upIn.delete(worktree);
  dropAddresses(worktree);
  if (existsSync(worktree)) dropApp(worktree);
  return null;
}

/** The services that are up, for the agent: where each is, and the file that has the same. */
export function servicesPrompt(addresses: ServiceUp[]): string {
  if (addresses.length === 0) return "";
  const lines = addresses.map(({ name, recipe, host, port }) => `- ${name} (${recipe}) at ${host}:${port}`);
  const [first] = addresses;
  return `# The repo's services

hive has brought these up for this step, in containers of this card's own, on ports that Docker picked:

${lines.join("\n")}

The same are in \`${SERVICES_FILE}\` at the root of the worktree, as \`${envName(first!.name)}_HOST\` and \`${envName(first!.name)}_PORT\` and so on for each. Git leaves that file alone, and hive brings the services down, and removes it, once no step needs them. Your commands can connect to these at ${LOOPBACK}, though to no other host, and \`hive test\` runs the tests on this Mac with the variables in that file.${appPrompt(appsOf(addresses))}`;
}

/** The command services that are up on the tailnet, each with its URL there. */
function appsOf(addresses: ServiceUp[]): AppUrl[] {
  return addresses.flatMap(({ name, url }) => (url === undefined ? [] : [{ name, url }]));
}

/** What the agent is told of the URLs on the tailnet, which are for the human, or nothing when there are none. */
function appPrompt(apps: AppUrl[]): string {
  if (apps.length === 0) return "";
  return `

The human can open ${apps.length === 1 ? "this" : "these"} from any device on this Mac's tailnet, such as their phone, though your commands can't reach ${apps.length === 1 ? "it" : "them"} there:

${apps.map(({ name, url }) => `- ${name} at ${url}`).join("\n")}

Put ${apps.length === 1 ? "this URL" : "these URLs"} in any pull request that you open or edit, so that whoever reads it can open the running app.`;
}

/** How the line that appLine gives starts. */
const APP_LINE = "Running on the tailnet: ";

/** The line that ends a reviewer's hand-off, with where each command service is on the tailnet, or nothing when none is. */
export function appLine(addresses: ServiceUp[]): string {
  const apps = appsOf(addresses);
  if (apps.length === 0) return "";
  return `${APP_LINE}${apps.map(({ name, url }) => `${name} at ${url}`).join(", ")}`;
}

/** A hand-off's text split into what comes before the line of appLine at its end, and that line with the blank line before it, which is empty when it has none. */
export function splitAppLine(text: string): { body: string; tail: string } {
  const at = text.lastIndexOf(`\n\n${APP_LINE}`);
  if (at === -1 || text.indexOf("\n", at + 2) !== -1) return { body: text, tail: "" };
  return { body: text.slice(0, at), tail: text.slice(at) };
}

/** A variable of SERVICES_FILE, as servicesFor writes it. */
const SERVICE_VARIABLE = /^([A-Z0-9_]+_(?:HOST|PORT))=(.*)$/;

/**
 * The host and port of each service that SERVICES_FILE in `folder` has, as
 * variables, or null when nothing is there. When a link or a folder is there, or
 * the file can't be read, it gives no variables, and `why`. Only those of the form
 * that servicesFor writes are taken, since the agent can write the file too, and
 * shouldn't set PATH and such for the tests through it.
 */
export function servicesEnv(folder: string): { env: Record<string, string>; why?: string } | null {
  const file = path.join(folder, SERVICES_FILE);
  const there = lstatSync(file, { throwIfNoEntry: false });
  if (there === undefined) return null;
  const none = (what: string) => ({ env: {}, why: `${SERVICES_FILE} ${what}, so the tests get no service's address from it.` });
  if (there.isSymbolicLink()) return none("is a link, though, and hive follows no link there");
  if (!there.isFile()) return none("isn't a file, though");
  let text: string;
  try {
    text = readFileSync(file, { encoding: "utf8", flag: constants.O_RDONLY | constants.O_NOFOLLOW });
  } catch (error) {
    return none(`can't be read, though (${(error as NodeJS.ErrnoException).code})`);
  }
  const lines = text.split("\n").map((line) => SERVICE_VARIABLE.exec(line));
  return { env: Object.fromEntries(lines.filter((found) => found !== null).map(([, name, value]) => [name!, value!])) };
}

/** A service's name as the start of a variable's: in capitals, with anything but letters and digits as _. */
function envName(name: string): string {
  return name.toUpperCase().replace(/[^A-Z0-9]/g, "_");
}

/** Runs docker in `folder`, with `input` on its stdin, and gives whether it worked and what it said: its output, or else its error. It never throws. */
function docker(folder: string, args: string[], input?: string): { ok: boolean; said: string } {
  const run = spawnSync("docker", args, { cwd: folder, input, encoding: "utf8" });
  if (run.error !== undefined) return { ok: false, said: `docker couldn't be run: ${run.error.message}` };
  const ok = run.status === 0;
  return { ok, said: (ok ? run.stdout : run.stderr || run.stdout).trim() };
}