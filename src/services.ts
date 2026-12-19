// The local services that a repo's cards need, as its hive.yaml names them
// from hive's own catalog, and the Compose file that hive would run for them.
// A repo picks a recipe and fills in its specifics. hive owns the rest: the
// image, the healthcheck, and the host ports, which a repo can never set, so
// that Docker picks each one and no two cards' ports can clash.

import { stringify } from "yaml";

/** The recipes that hive knows how to run. */
export const RECIPES = ["postgres", "redis", "command"] as const;

export type Recipe = (typeof RECIPES)[number];

/** A database or cache, run from its own image. */
export interface DataService {
  recipe: "postgres" | "redis";
  /** The image's tag, when the repo names one. */
  version?: string;
  /** Variables set in its container, over the recipe's own. */
  env: Record<string, string>;
}

/** A command of the repo's, such as its app, run in a Node image with the checkout as its folder. */
export interface CommandService {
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

export type Service = DataService | CommandService;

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

/** The Compose file that runs the services, with the command services in `checkout`. Every port is the container's alone, so Docker picks the host's. */
export function composeFile(services: Services, checkout: string): string {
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
            ports: [String(recipe.port)],
            healthcheck: { test: [...recipe.test], ...HEALTH },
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
          volumes: [{ type: "bind", source: literal(checkout), target: "/app" }],
          command: ["sh", "-c", literal(run)],
          ...(Object.keys(service.env).length === 0 ? {} : { environment: literalEnv(service.env) }),
          ports: [String(service.port)],
          ...(service.depends_on.length === 0 ? {} : { depends_on: Object.fromEntries(service.depends_on.map((other) => [other, { condition: "service_healthy" }])) }),
          healthcheck: { test: ["CMD", "node", "-e", check], ...HEALTH, start_period: COMMAND_START },
        },
      ];
    }),
  );
  return stringify({ services: all });
}
